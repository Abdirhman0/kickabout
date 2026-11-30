import { AsyncLocalStorage } from "node:async_hooks";
import { and, eq } from "drizzle-orm";
import { countries, entityXref, leagues, players, teams, venues, type DbOrTx, type Point } from "@pw/db";
import { isOpenProvider, type ProviderLeague, type ProviderTeam, type ProviderVenue, type XrefProvider } from "@pw/providers";
import { lookupCountry } from "./geo.ts";

const logoScope = new AsyncLocalStorage<(() => void)[]>();

/** Runs `fn` (a DB transaction) and fires the logo callbacks it queued only when it succeeded. */
export async function deferLogos<T>(fn: () => Promise<T>): Promise<T> {
  const q: (() => void)[] = [];
  const out = await logoScope.run(q, fn);
  for (const j of q) j();
  return out;
}

type EntityType = "team" | "league" | "player" | "venue" | "fixture";

/** Provider ids → internal uuids (entity_xref). Unknown entities are created from provider data (§8.2 step 1). */
export class EntityResolver {
  /** Cache shared across transactions of one worker (ids never change once linked). */
  constructor(private readonly cache = new Map<string, string>()) {}

  /** Called when a new team/league with a provider logo URL is created (logo caching, §6.7). */
  onNewLogo: ((kind: "team" | "league", provider: XrefProvider, providerId: string, entityId: string, url: string) => void) | null = null;
  /** Called when an open-source team has no provider logo (→ TheSportsDB badge search fallback). */
  onMissingLogo: ((entityId: string, name: string, country: string | null) => void) | null = null;
  /** entityId → last applied metadata signature (open sources refresh names/colours/logos when the provider changes them). */
  private readonly meta = new Map<string, string>();

  /** Logo callbacks fire only after the surrounding transaction committed (see `deferLogos`); outside a scope: now. */
  private later<A extends unknown[]>(fn: ((...a: A) => void) | null, ...args: A): void {
    if (!fn) return;
    const q = logoScope.getStore();
    if (q) q.push(() => fn(...args));
    else fn(...args);
  }

  clearCache(): void {
    this.cache.clear();
    this.meta.clear();
  }

  private ck = (p: XrefProvider, t: EntityType, id: string) => `${p}:${t}:${id}`;

  async lookup(tx: DbOrTx, provider: XrefProvider, type: EntityType, providerId: string): Promise<string | null> {
    const k = this.ck(provider, type, providerId);
    const hit = this.cache.get(k);
    if (hit) return hit;
    const [row] = await tx
      .select({ id: entityXref.entityId })
      .from(entityXref)
      .where(and(eq(entityXref.provider, provider), eq(entityXref.providerId, providerId), eq(entityXref.entityType, type)))
      .limit(1);
    if (row) this.cache.set(k, row.id);
    return row?.id ?? null;
  }

  async link(tx: DbOrTx, provider: XrefProvider, type: EntityType, providerId: string, entityId: string): Promise<void> {
    await tx.insert(entityXref).values({ provider, providerId, entityType: type, entityId, confidence: 1, isManual: false }).onConflictDoNothing();
    this.cache.set(this.ck(provider, type, providerId), entityId);
  }

  async country(tx: DbOrTx, name: string | null | undefined): Promise<{ id: string; centroid: Point | null } | null> {
    const c = lookupCountry(name);
    if (!c) return null;
    const k = `country:${c.iso2}`;
    const cached = this.cache.get(k);
    const centroid = { lat: c.lat, lng: c.lng };
    if (cached) return { id: cached, centroid };
    let [row] = await tx.select({ id: countries.id, centroid: countries.centroid }).from(countries).where(eq(countries.iso2, c.iso2)).limit(1);
    if (!row) {
      await tx.insert(countries).values({ iso2: c.iso2, name: c.name, centroid }).onConflictDoNothing();
      [row] = await tx.select({ id: countries.id, centroid: countries.centroid }).from(countries).where(eq(countries.iso2, c.iso2)).limit(1);
    }
    this.cache.set(k, row!.id);
    return { id: row!.id, centroid: row!.centroid ?? centroid };
  }

  async league(tx: DbOrTx, provider: XrefProvider, l: ProviderLeague): Promise<string> {
    if (isOpenProvider(provider)) return this.openLeague(tx, provider, l);
    const found = await this.lookup(tx, provider, "league", l.id);
    if (found) return found;
    let id: string | undefined;
    if (l.afId !== null) [{ id } = { id: undefined }] = await tx.select({ id: leagues.id }).from(leagues).where(eq(leagues.afLeagueId, l.afId)).limit(1);
    if (!id) {
      const country = await this.country(tx, l.country);
      const kind = /cup|copa|coupe|pokal|trophy/i.test(l.name) ? "cup" : !country && /uefa|conmebol|world|afc|caf|concacaf/i.test(l.name) ? "international" : "league";
      [{ id } = { id: undefined }] = await tx
        .insert(leagues)
        .values({
          name: l.name, shortName: l.name.length > 16 ? l.name.split(/\s+/).map((w) => w[0]).join("").toUpperCase() : l.name,
          afLeagueId: l.afId, fdCode: provider === "footballdata" ? l.id : null, countryId: country?.id ?? null, kind,
          tier: kind === "league" ? 1 : null,
        })
        .returning({ id: leagues.id });
      if (l.logo && id) this.later(this.onNewLogo, "league", provider, l.id, id, l.logo);
    }
    await this.link(tx, provider, "league", l.id, id!);
    return id!;
  }

  /** Tracked competition (ESPN / TheSportsDB): created or refreshed with the configured name, priority, country and logo URL. */
  private async openLeague(tx: DbOrTx, provider: XrefProvider, l: ProviderLeague): Promise<string> {
    let id = await this.lookup(tx, provider, "league", l.id);
    if (!id && l.competitionKey) [{ id } = { id: null }] = await tx.select({ id: leagues.id }).from(leagues).where(eq(leagues.competitionKey, l.competitionKey)).limit(1);
    const country = await this.country(tx, l.country);
    const kind = l.kind ?? "league";
    const values = {
      name: l.name,
      shortName: l.name.length > 16 ? l.name.split(/\s+/).map((w) => w[0]).join("").toUpperCase().slice(0, 6) : l.name,
      countryId: country?.id ?? null,
      countryName: l.country,
      kind,
      tier: kind === "league" ? 1 : null,
      priority: l.priority ?? null,
      competitionKey: l.competitionKey ?? null,
      logoUrl: l.logo,
    };
    const sig = JSON.stringify(values);
    if (!id) {
      [{ id } = { id: null }] = await tx.insert(leagues).values(values).returning({ id: leagues.id });
      if (l.logo && id) this.later(this.onNewLogo, "league", provider, l.id, id, l.logo);
    } else if (this.meta.get(id) !== sig) {
      const [old] = await tx.select({ logoUrl: leagues.logoUrl, logoKey: leagues.logoKey }).from(leagues).where(eq(leagues.id, id)).limit(1);
      await tx.update(leagues).set(values).where(eq(leagues.id, id));
      if (l.logo && (old?.logoUrl !== l.logo || !old?.logoKey)) this.later(this.onNewLogo, "league", provider, l.id, id, l.logo);
    }
    this.meta.set(id!, sig);
    await this.link(tx, provider, "league", l.id, id!);
    return id!;
  }

  /** Open-source team: provider name / abbreviation / colours / logo URL are authoritative and refreshed on change. */
  private async openTeam(tx: DbOrTx, provider: XrefProvider, t: ProviderTeam, countryName: string | null): Promise<string> {
    let id = await this.lookup(tx, provider, "team", t.id);
    const country = await this.country(tx, t.country ?? countryName);
    const short = (t.code ?? t.name.replace(/[^A-Za-z]/g, "").slice(0, 3)).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4) || "TBD";
    const values = {
      name: t.name, shortName: short, countryId: country?.id ?? null, isNational: false,
      primaryColor: t.primaryColor ?? null, secondaryColor: t.secondaryColor ?? null, logoUrl: t.logo,
    };
    const sig = JSON.stringify(values);
    let fresh = false;
    if (!id) {
      [{ id } = { id: null }] = await tx.insert(teams).values(values).returning({ id: teams.id });
      fresh = true;
    } else if (this.meta.get(id) !== sig) {
      const [old] = await tx.select({ logoUrl: teams.logoUrl, logoKey: teams.logoKey }).from(teams).where(eq(teams.id, id)).limit(1);
      // keep a logo found by the badge fallback when the provider has none
      const set = t.logo ? values : { ...values, logoUrl: old?.logoUrl ?? null };
      await tx.update(teams).set(set).where(eq(teams.id, id));
      fresh = !!t.logo && (old?.logoUrl !== t.logo || !old?.logoKey);
      if (!t.logo && !old?.logoUrl) this.later(this.onMissingLogo, id, t.name, t.country ?? countryName);
    }
    if (fresh && t.logo) this.later(this.onNewLogo, "team", provider, t.id, id!, t.logo);
    else if (fresh && !t.logo) this.later(this.onMissingLogo, id!, t.name, t.country ?? countryName);
    this.meta.set(id!, sig);
    await this.link(tx, provider, "team", t.id, id!);
    return id!;
  }

  async team(tx: DbOrTx, provider: XrefProvider, t: ProviderTeam, countryName: string | null): Promise<string> {
    if (isOpenProvider(provider)) return this.openTeam(tx, provider, t, countryName);
    const found = await this.lookup(tx, provider, "team", t.id);
    if (found) return found;
    const afId = provider === "apifootball" ? Number(t.id) : null;
    let id: string | undefined;
    if (afId !== null && Number.isFinite(afId)) [{ id } = { id: undefined }] = await tx.select({ id: teams.id }).from(teams).where(eq(teams.afTeamId, afId)).limit(1);
    if (!id) {
      const country = await this.country(tx, t.country ?? countryName);
      const short = (t.code ?? t.name.replace(/[^A-Za-z]/g, "").slice(0, 3)).toUpperCase().slice(0, 4) || "TBD";
      [{ id } = { id: undefined }] = await tx
        .insert(teams)
        .values({
          name: t.name, shortName: short, afTeamId: afId !== null && Number.isFinite(afId) ? afId : null, countryId: country?.id ?? null,
          isNational: false, primaryColor: t.primaryColor ?? null,
        })
        .returning({ id: teams.id });
      if (t.logo && id) this.later(this.onNewLogo, "team", provider, t.id, id, t.logo);
    }
    await this.link(tx, provider, "team", t.id, id!);
    return id!;
  }

  async venue(tx: DbOrTx, provider: XrefProvider, v: ProviderVenue | null): Promise<{ id: string; geom: Point | null } | null> {
    if (!v || (!v.id && !v.name)) return null;
    const pid = v.id ?? `name:${v.name}`;
    const geomIn = v.lat !== undefined && v.lat !== null && v.lng !== undefined && v.lng !== null ? { lat: v.lat, lng: v.lng } : null;
    let id = await this.lookup(tx, provider, "venue", pid);
    if (!id && provider === "apifootball" && v.id) [{ id } = { id: null }] = await tx.select({ id: venues.id }).from(venues).where(eq(venues.afVenueId, Number(v.id))).limit(1);
    if (!id) {
      [{ id } = { id: null }] = await tx
        .insert(venues)
        .values({
          name: v.name ?? "Unknown venue", city: v.city, capacity: v.capacity ?? null, geom: geomIn,
          afVenueId: provider === "apifootball" && v.id ? Number(v.id) : null,
        })
        .returning({ id: venues.id });
      await this.link(tx, provider, "venue", pid, id!);
      return { id: id!, geom: geomIn };
    }
    await this.link(tx, provider, "venue", pid, id);
    const [row] = await tx.select({ geom: venues.geom }).from(venues).where(eq(venues.id, id)).limit(1);
    if (!row?.geom && geomIn) {
      await tx.update(venues).set({ geom: geomIn }).where(eq(venues.id, id));
      return { id, geom: geomIn };
    }
    return { id, geom: row?.geom ?? null };
  }

  async player(tx: DbOrTx, provider: XrefProvider, pid: string | null, name: string | null, teamId: string | null): Promise<string | null> {
    if (!pid || !name) return null;
    const found = await this.lookup(tx, provider, "player", pid);
    if (found) return found;
    const afId = provider === "apifootball" ? Number(pid) : null;
    let id: string | undefined;
    if (afId !== null && Number.isFinite(afId)) [{ id } = { id: undefined }] = await tx.select({ id: players.id }).from(players).where(eq(players.afPlayerId, afId)).limit(1);
    if (!id)
      [{ id } = { id: undefined }] = await tx
        .insert(players)
        .values({ fullName: name, knownAs: name, currentTeamId: teamId, afPlayerId: afId !== null && Number.isFinite(afId) ? afId : null })
        .returning({ id: players.id });
    await this.link(tx, provider, "player", pid, id!);
    return id!;
  }
}

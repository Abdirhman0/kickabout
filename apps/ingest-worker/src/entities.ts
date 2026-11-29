import { and, eq } from "drizzle-orm";
import { countries, entityXref, leagues, players, teams, venues, type DbOrTx, type Point } from "@pw/db";
import type { ProviderLeague, ProviderTeam, ProviderVenue, XrefProvider } from "@pw/providers";
import { lookupCountry } from "./geo.ts";

type EntityType = "team" | "league" | "player" | "venue" | "fixture";

/** Provider ids → internal uuids (entity_xref). Unknown entities are created from provider data (§8.2 step 1). */
export class EntityResolver {
  /** Cache shared across transactions of one worker (ids never change once linked). */
  constructor(private readonly cache = new Map<string, string>()) {}

  /** Called when a new team/league with a provider logo URL is created (logo caching, §6.7). */
  onNewLogo: ((kind: "team" | "league", provider: XrefProvider, providerId: string, entityId: string, url: string) => void) | null = null;

  clearCache(): void {
    this.cache.clear();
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
      if (l.logo && id) this.onNewLogo?.("league", provider, l.id, id, l.logo);
    }
    await this.link(tx, provider, "league", l.id, id!);
    return id!;
  }

  async team(tx: DbOrTx, provider: XrefProvider, t: ProviderTeam, countryName: string | null): Promise<string> {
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
      if (t.logo && id) this.onNewLogo?.("team", provider, t.id, id, t.logo);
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

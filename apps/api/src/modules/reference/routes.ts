import type { FastifyInstance } from "fastify";
import { Iso2Param, RefSeasonQuery } from "@pw/contracts";
import type { Deps } from "../../lib/deps.ts";
import { IdParam, params, query } from "../../lib/http.ts";
import { canonicalTeamId, defaultSeason, getCountry, getLeague, getPlayer, getTeam, squadOf, transfersOf } from "./queries.ts";

/** Reference routes (§8.4): teams, squads, transfers, players, leagues, countries. Public, read-only. */
export default async function referenceRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { sql } = deps;
  const cache = { "cache-control": "public, max-age=60" };

  app.get("/teams/:id", async (req, reply) => {
    const { id } = params(req, IdParam);
    return reply.headers(cache).send(await getTeam(sql, id));
  });

  app.get("/teams/:id/squad", async (req, reply) => {
    const { id } = params(req, IdParam);
    const { season } = query(req, RefSeasonQuery);
    await getTeam(sql, id); // 404s
    const canonical = await canonicalTeamId(sql, id);
    const s = season ?? (await defaultSeason(sql, canonical));
    return reply.headers(cache).send({ teamId: id, season: s, players: await squadOf(sql, canonical, s) });
  });

  app.get("/teams/:id/transfers", async (req, reply) => {
    const { id } = params(req, IdParam);
    const { season } = query(req, RefSeasonQuery);
    await getTeam(sql, id);
    const canonical = await canonicalTeamId(sql, id);
    const s = season ?? (await defaultSeason(sql, canonical));
    return reply.headers(cache).send({ ...(await transfersOf(sql, canonical, s)), teamId: id });
  });

  app.get("/players/:id", async (req, reply) => {
    const { id } = params(req, IdParam);
    return reply.headers(cache).send(await getPlayer(sql, id));
  });

  app.get("/leagues/:id", async (req, reply) => {
    const { id } = params(req, IdParam);
    const { season } = query(req, RefSeasonQuery);
    return reply.headers(cache).send(await getLeague(sql, id, season));
  });

  app.get("/countries/:iso2", async (req, reply) => {
    const { iso2 } = params(req, Iso2Param);
    return reply.headers(cache).send(await getCountry(sql, iso2));
  });
}

// D1 maps each owner to their allowed projects. Demo and adapter data never mix.
import { saasProjects } from "../data/saas-projects.mjs";
import {
  aggregateSnapshots,
  fetchProjectMetrics,
  normalizeSnapshot,
  periodForRange,
  validateRange,
} from "../api/_lib/metrics.mjs";

export function normalizeDemo(project, range, raw) {
  if (
    !project ||
    validateRange(range) !== range ||
    raw?.currency !== "MYR" ||
    raw?.status !== "sample" ||
    raw?.range !== range
  )
    throw Error("invalid_fixture");
  const normalized = normalizeSnapshot(raw, project, range, "sample");
  const { start, end } = periodForRange(range, normalized.period.end);
  if (start !== normalized.period.start || end !== normalized.updatedAt) throw Error("invalid_period");
  return normalized;
}

export async function dashboard(db, uid, range, adapters = null) {
  const { results } = await db
    .prepare(
      "SELECT p.project, s.payload FROM portfolio p LEFT JOIN snapshots s ON s.owner=p.owner AND p.project=s.project AND s.window=? WHERE p.owner=?",
    )
    .bind(range, uid)
    .all();
  const selected = new Map(results.map(({ project, payload }) => [project, payload]));
  // Render display values from the checked-in registry only. Do not expose adapter
  // names or direct the local browser to any live projects.
  const projects = await Promise.all(
    saasProjects
      .filter(({ id }) => selected.has(id))
      .map(async (project) => {
        const { id, name, category, vendorNoun, description } = project;
        const raw = selected.get(id);
        const metrics = adapters
          ? await fetchProjectMetrics(project, range, adapters)
          : raw
            ? normalizeDemo(project, range, JSON.parse(raw))
            : { projectId: id, status: "unavailable", reason: "missing_fixture" };
        return {
          id,
          name,
          category,
          vendorNoun,
          description,
          links: adapters ? project.links || [] : [],
          metrics,
        };
      }),
  );
  const aggregate = aggregateSnapshots(
    projects.map((p) => p.metrics),
    projects.length,
  );
  return {
    mode: adapters ? "live" : "sample",
    range,
    generatedAt: new Date().toISOString(),
    projects,
    aggregate,
  };
}

import { readdir } from "node:fs/promises";

export async function loadRoutes() {
  const directory = new URL("./routes/", import.meta.url);
  const routes = new Map();
  for (const name of (await readdir(directory)).filter((file) => file.endsWith(".route.mjs"))) {
    const { path, handle } = await import(new URL(name, directory));
    routes.set(path, handle);
  }
  return routes;
}

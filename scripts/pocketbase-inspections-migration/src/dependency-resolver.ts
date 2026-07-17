import type { DependencyGraph, PocketBaseCollection } from "./types.js";
import { fieldsOf } from "./schema-inspector.js";

export function collectionDependencies(collections: PocketBaseCollection[]): Record<string, string[]> {
  const byId = new Map(collections.map((collection) => [collection.id, collection.name]));
  const names = new Set(collections.map((collection) => collection.name));
  const dependencies: Record<string, string[]> = {};

  for (const collection of collections) {
    const related = new Set<string>();
    for (const field of fieldsOf(collection).filter((candidate) => candidate.type === "relation")) {
      const relatedId = String(field.collectionId ?? field.options?.collectionId ?? "");
      const relatedName = byId.get(relatedId);
      if (relatedName && names.has(relatedName) && relatedName !== collection.name) related.add(relatedName);
    }
    dependencies[collection.name] = [...related].sort();
  }

  return dependencies;
}

export function resolveDependencyGraph(collections: PocketBaseCollection[]): DependencyGraph {
  const dependencies = collectionDependencies(collections);
  const dependents: Record<string, string[]> = Object.fromEntries(collections.map((collection) => [collection.name, []]));
  for (const [name, deps] of Object.entries(dependencies)) {
    for (const dep of deps) {
      dependents[dep] ??= [];
      dependents[dep].push(name);
    }
  }
  for (const value of Object.values(dependents)) value.sort();

  const cycles = detectCycles(dependencies);
  const cycleMembers = new Set(cycles.flat());
  const remaining = new Map(Object.entries(dependencies).map(([name, deps]) => [name, new Set(deps)]));
  const order: string[] = [];

  while (remaining.size > 0) {
    const ready = [...remaining.entries()]
      .filter(([name, deps]) => deps.size === 0 || (deps.size === 1 && deps.has(name)) || cycleMembers.has(name))
      .map(([name]) => name)
      .sort();
    if (ready.length === 0) break;
    for (const name of ready) {
      if (!remaining.has(name)) continue;
      order.push(name);
      remaining.delete(name);
      for (const deps of remaining.values()) deps.delete(name);
    }
  }

  const blocked = Object.fromEntries([...remaining.entries()].map(([name, deps]) => [name, [...deps].sort()]));
  return { order, dependencies, dependents, cycles, blocked };
}

function detectCycles(dependencies: Record<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];

  const visit = (name: string): void => {
    if (visiting.has(name)) {
      const start = stack.indexOf(name);
      if (start >= 0) {
        const cycle = stack.slice(start);
        const key = cycle.slice().sort().join("|");
        if (!cycles.some((existing) => existing.slice().sort().join("|") === key)) cycles.push(cycle);
      }
      return;
    }
    if (visited.has(name)) return;
    visiting.add(name);
    stack.push(name);
    for (const dep of dependencies[name] ?? []) visit(dep);
    stack.pop();
    visiting.delete(name);
    visited.add(name);
  };

  for (const name of Object.keys(dependencies).sort()) visit(name);
  return cycles;
}

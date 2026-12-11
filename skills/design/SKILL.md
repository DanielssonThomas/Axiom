---
name: design
description: Choose a maintainable implementation by finding existing owners, capabilities, and contracts before adding code. Use when adding files, implementing new behavior, or refactoring.
---

# Reusable design

## When to use

Use when choosing where behavior belongs or deciding whether to extend a component. Follow AX-02, AX-03, AX-07, and AX-09.

## Procedure

1. State the responsibility in terms of an observable result and identify its current owner. Search relevant implementation, tests, and repository tools for existing behavior before writing a new component.
2. Reuse the existing owner and public interface when they fit. Consider composing existing capabilities or extending the owner when the same responsibility needs new behavior.
3. Before choosing new paths, inspect where someone would look for the responsibility. Compare a cohesive flat placement with a directory that lets readers skip unrelated work. If existing architecture or known follow-up work establishes a growing family, name its boundary now and add only what the task needs. Review repeated prefixes for shared ownership. Use directory context to reduce repetition while keeping filenames recognizable in editors and diagnostics.
4. Introduce an abstraction when it has a distinct responsibility and a clear owner. Keep a simple operation cohesive when splitting it would add callers and files without independent behavior.
5. Place named shared contracts at their authoritative source and derive or import their consumers. Keep implementation details local and identify the existing behavior the change must preserve.
6. Improve adjacent organization when the move is small and in scope. Check imports, docs, configuration, build inputs, and test discovery. Preserve public paths and framework rules unless changing them is authorized. Defer broader moves and record the affected boundary.

## Expected evidence

Identify the responsibility, owner, and existing capabilities inspected. For a meaningful new boundary or move, explain why the placement helps readers and what verification protects consumers. Routine reversible placement needs no separate plan or approval.

---
name: verify
description: Verify acceptance criteria against the delivered source and running system. For regressions, keep required existing acceptance checks in the verification run before and after the fix.
---

# Verify the outcome

## When to use

Use when changing executable behavior, reviewing acceptance, or verifying a delivered revision. Follow AX-04, AX-05, and AX-09.

## Procedure

1. Map each criterion to an observable outcome and find the repository's existing test and runtime commands. Identify which criteria need a running application or a real host.
2. For executable behavior, write a test that fails for the requested missing behavior. Save the regression in its own edit. Run the repository's verification command as a separate action before changing implementation. Include both the failing regression and the protected acceptance checks in that run. Check that the regression fails for the intended reason and that the existing acceptance checks still pass. Use meaningful inputs and outputs through the normal entry point. Record a concrete justification and compensating check when a meaningful RED test cannot run.
3. Run the affected regression and protected acceptance checks after the change. Run verification commands separately from inspections when their exit statuses must be independently observed. Run relevant repository-native type, build, and acceptance checks. Treat expected RED as development evidence.
4. Exercise affected runtime behavior through its real entry point when applicable. Record the action, resulting state, environment, and artifact. Use test and build output for the conditions those commands measured.
5. For added or moved files, review the delivered tree from the owning directory. Check that related work is findable, unrelated areas can stay collapsed, and additional nesting earns its place. Exercise affected entry points and confirm the normal runner discovers and executes the original and new tests. Check changed references and public paths.
6. Compare evidence to the final relevant source, configuration, and policy. Rerun affected checks after changes. Carry each required failed, blocked, unrun, missing, or stale result into the completion decision.

## Expected evidence

Report each criterion, exact command or live action, tested identity, result, and artifact. Record why a required check could not run or why a check does not apply. Keep unverified work visible at handoff.

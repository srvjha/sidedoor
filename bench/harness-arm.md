# Harness arm (placeholder for the orchestrator)

The CLI arm (`bench/run.mjs`) compares the two tools directly. The harness arm measures what an agent actually gets in three conditions. Each one answers the same `question` from `bench/tasks.json`:

1. **baseline**: the agent's built-in WebSearch/WebFetch only.
2. **rsrc**: baseline plus the rsrc skill.
3. **sidedoor**: baseline plus `skills/sidedoor/SKILL.md`.

Suggested protocol (fill in when run):

- Model, harness version, date:
- For each task and condition, run N=3 fresh sessions. Record the final answer, the tool calls made, total input/output tokens, wall time, and whether any login/opt-in command was attempted (that must be 0 for sidedoor without user approval).
- Score each answer against the task's `expect` facts, using the same truth values `run.mjs` fetches: `pass` / `partial` / `error` (no answer or an admitted failure) / `false_success` (a confident answer that contradicts upstream or falls outside the date window).
- Report: a pass rate per condition, false_success count, median tokens and median latency. Put a per-task table here and a summary in README "Benchmark".

## Results

_Pending: to be filled by the orchestrator._

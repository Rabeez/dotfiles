# Subagent delegation

Use the installed `pi-subagents` roles proactively when a bounded child can improve speed, specialization, independent verification, or context isolation.

- Parallelize independent codebase exploration, external research, and review work when the tasks do not write the same files or depend on one another's results.
- Use the smallest useful number of children. Do not delegate trivial work, tightly coupled edits, or tasks that are faster and clearer to complete directly.
- Prefer `scout` for codebase reconnaissance, `researcher` for sourced web research, `worker` for an approved implementation slice, `reviewer` for independent review, `oracle` for a risky decision or second opinion, and `delegate` for a general bounded task.
- Keep one writer per file set. Do not run parallel writers over overlapping files.
- Give every child a narrow task, expected output, relevant paths or context, and verification criteria.
- Continue useful parent work while independent children run, then reconcile their findings before acting.
- Treat child output as evidence to evaluate, not as authority. Verify consequential findings and implementation results before summarizing.
- Use the currently selected preferred role when it fits; choose a different role when the task clearly calls for another specialist.
- For general scheduled or cron-style checks, use the `delegate` role so the child inherits the active parent session model. Use a model-pinned specialist in a schedule only when the operator explicitly requests that specialist or model.

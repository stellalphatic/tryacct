# Related work

- [Microsandbox](https://github.com/zerocore-ai/microsandbox) and [Sandstorm](https://github.com/deeplethe/sandstorm) focus on sandbox or microVM lifecycle, including guest isolation and forks.
- [LayerFS](https://github.com/Ephemeral-AI-Lab/layerfs) explores copy-on-write workspaces for agent tasks.
- [AgentCgroup](https://github.com/eunomia-bpf/agentcgroup) and [Cordon](https://uncoalesced.com/projects/cordon) focus on resource controls per agent tool call.
- [AgentRAMBench](https://github.com/agentrambench/agentrambench) measures harness memory against a mock model.

TryAcct's intended role is an attempt record: command execution, kernel accounting, leftover cleanup, workspace copies, traces, and a local dashboard. It does not replace these systems, and does not grade correctness. [Spec2Eval](https://github.com/stellalphatic/spec2eval) is the separate correctness grader; [AgentTape](https://github.com/waqas-rashid1/agent-tape) records agent I/O.

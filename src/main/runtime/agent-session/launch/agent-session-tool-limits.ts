/** Tools the app withholds from a session at launch instead of trusting its instructions; true withholds. */
export type AgentSessionToolLimits = {
  /** Shell commands, including the agent's file reads and searches run through a shell. */
  shell: boolean
  /** The agent's own hidden subagents, which it would wait on instead of being woken by Orca mail. */
  subagents: boolean
}

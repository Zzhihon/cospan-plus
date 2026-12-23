const CWD = {
  type: 'string',
  description: 'Absolute path to the workspace/repository directory.',
};

export const REVIEW_MCP_TOOLS = [
  {
    name: 'cospan_review',
    description:
      'Have other models review the current change independently, all on one pinned code ' +
      'snapshot. Start with `by`; it returns `review_id` and `job_ids`. Wait with `cospan_wait`, ' +
      'then call again with `review_id` for the merged findings: which are flagged by several ' +
      'reviewers, and which point at files edited since. Give the user the findings and your own ' +
      'check of each; record their decisions with `cospan_decide`.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: CWD,
        by: { type: 'string', description: 'Reviewers, e.g. "codex/sol,claude/opus".' },
        base: { type: 'string', description: 'Git ref to compare with. Default: what is new.' },
        focus: { type: 'string', description: 'What to look at especially.' },
        author: { type: 'string', description: 'Harness that wrote the change, e.g. "claude".' },
        review_id: { type: 'string', description: 'Read this review instead of starting one.' },
      },
      required: ['cwd'],
    },
  },
  {
    name: 'cospan_diff',
    description: 'Show the isolated changes of a finished writable job.',
    inputSchema: {
      type: 'object',
      properties: { cwd: CWD, id: { type: 'string', description: 'Job ID.' } },
      required: ['cwd', 'id'],
    },
  },
  {
    name: 'cospan_decide',
    description:
      "Record the user's decision: apply (`accept`) or drop (`reject`) a job's isolated changes, " +
      'or mark review findings right or wrong. Call it only after the user decided; never decide ' +
      'for them.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: CWD,
        decision: { type: 'string', enum: ['accept', 'reject'] },
        id: { type: 'string', description: 'Job ID, or review ID together with `findings`.' },
        findings: {
          type: 'array',
          items: { type: 'string' },
          description: 'Finding IDs such as "A1", for a review.',
        },
      },
      required: ['cwd', 'decision', 'id'],
    },
  },
];

function reviewArgs(args) {
  if (args.review_id) return ['review', 'show', String(args.review_id)];
  const cli = ['review', '--by', String(args.by || ''), '--json'];
  if (args.base) cli.push('--base', String(args.base));
  if (args.focus) cli.push('--prompt', String(args.focus));
  if (args.author) cli.push('--author', String(args.author));
  return cli;
}

export const REVIEW_TOOL_ARGS = {
  cospan_review: reviewArgs,
  cospan_diff: (args) => ['diff', String(args.id)],
  cospan_decide(args) {
    const decision = args.decision === 'accept' ? 'accept' : 'reject';
    const findings = Array.isArray(args.findings) ? args.findings.map(String) : [];
    return findings.length
      ? ['review', decision, String(args.id), ...findings]
      : [decision, String(args.id)];
  },
};

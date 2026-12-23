export type Job = {
  id: string;
  status: string;
  target: string;
  model: string | null;
  readonly: boolean;
  cwd: string;
  title: string;
  caller_host: string | null;
  started_at: string;
  finished_at: string | null;
};
/** `outputs` are files git ignores, which `files` leaves out. */
export type Change = Job & { files: string[]; outputs: string[] };
export type Failure = Job & { message: string; category: string | null; resumable: boolean };
export type Finding = {
  id: string;
  by: string;
  file: string | null;
  line: number | null;
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  fix: string;
  also_flagged_by: string[];
  decision: 'accepted' | 'rejected' | null;
};
export type Review = {
  id: string;
  cwd: string;
  workspace: string;
  started_at: string;
  undecided: number;
  findings: Finding[];
};
export type Target = { target: string; state: string; message: string; at: string };
export type Inbox = {
  changes: Change[];
  reviews: Review[];
  failures: Failure[];
  running: Job[];
  recent: Job[];
  targets: Target[];
};
export type SessionFact = {
  agent: string;
  session_id: string;
  at: string | null;
  text: string;
  why?: string | null;
};
export type Project = {
  name: string;
  path: string | null;
  stage: 'needs_you' | 'working' | 'stalled' | 'recent' | 'quiet';
  /** False: outside the board's allowed list, so only its state is known. */
  tracked: boolean;
  agents_working: number;
  agents_blocked: number;
  waiting: SessionFact[];
  doing: SessionFact[];
  dispatched: { changes: number; reviews: number; failures: number; running: number };
  last_activity: string | null;
  dirty?: number | null;
  open_prs?: number | null;
  note?: { text: string; updated: string } | null;
  last_conclusion?: { text: string; at: string | null } | null;
};
type Source = { ok: boolean; error?: string; collected_at?: string | null; stale?: boolean };
export type Overview = {
  at: string;
  sources: { orca: Source; board: Source };
  projects: Project[];
  inbox: Inbox;
};
/** `ok: false` carries what cospan printed, for the person to read. */
export type Outcome = { ok: boolean; text: string };

declare module 'orca' {
  interface PluginRequests {
    'overview.get': { output: { overview: Overview | null; error: string | null } };
    'job.act': {
      input: { id: string; cwd: string; action: 'accept' | 'reject' | 'restart' | 'dismiss' };
      output: Outcome;
    };
    'job.read': { input: { id: string; cwd: string; what: 'diff' | 'result' }; output: Outcome };
    'finding.decide': {
      input: { review: string; cwd: string; finding: string; decision: 'accept' | 'reject' };
      output: Outcome;
    };
    'review.start': { output: Outcome };
  }
  interface PluginPanelEvents {
    'overview.changed': { overview: Overview };
  }
}

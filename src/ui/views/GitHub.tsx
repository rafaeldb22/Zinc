// GitHub inside Zinc: browse your repos like on github.com (code, commits, issues, PRs, releases) and let
// the AI change them. «Trabajar con IA» clones the repo (or reuses an existing clone) and opens the terminal
// there with Claude Code; the «Cambios» tab shows what it changes live, with commit and push buttons.
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import {
  ArrowDownToLine, ArrowUpFromLine, ChevronRight, CircleDot, ExternalLink, File, Folder, FolderGit2, FolderOpen,
  GitCommitHorizontal, GitPullRequest, Lock, RefreshCw, Search, Sparkles, Tag,
} from "lucide-react";
import { app } from "../../app";
import { changeKind, diffLines, parseStatus, type GitStatus } from "../../core/git";
import { reportError, useUi } from "../store";
import { Badge, Button, cx, Empty, Header, IconButton, Input, Markdown, relTime, Segmented, Split, TextArea } from "../kit";

// ---------- API ----------
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- GitHub JSON
const gh = <T = J,>(path: string, o: { method?: string; body?: unknown; raw?: boolean } = {}) =>
  invoke<T>("gh_api", { method: o.method ?? "GET", path, body: o.body ?? null, raw: o.raw ?? false });
const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");
const TONE = { ok: "text-ok", warn: "text-warn", danger: "text-danger", accent: "text-accent" } as const;
const isNoLogin = (e: unknown) => String(e).includes("NO_LOGIN");

function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, loading: true, error: undefined }));
    fn().then((data) => live && set({ data, loading: false }), (error) => live && set({ error, loading: false }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

// ---------- view ----------
type Tab = "code" | "changes" | "commits" | "issues" | "pulls" | "releases";

export default function GitHub() {
  const route = useUi((s) => s.route);
  const go = useUi((s) => s.go);
  const repos = useAsync(() => gh<J[]>("/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member"), []);
  const clones = useAsync(() => invoke<Record<string, string>>("git_find_clones"), []);
  const [q, setQ] = useState("");
  const selected = route.arg ?? repos.data?.[0]?.full_name;
  const repo = repos.data?.find((r) => r.full_name === selected);

  if (repos.error) return isNoLogin(repos.error) ? <Login onDone={repos.reload} /> : <Empty icon={FolderGit2} title="No se pudo cargar GitHub">{String(repos.error)}</Empty>;
  const list = (repos.data ?? []).filter((r) => r.full_name.toLowerCase().includes(q.toLowerCase()));

  return (
    <Split id="github" initial={260} left={
      <div className="flex flex-col h-full bg-sidebar">
        <div className="p-2 border-b border-line flex items-center gap-1">
          <div className="relative flex-1">
            <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar repositorio" className="pl-7 h-7 text-xs w-full" />
          </div>
          <IconButton icon={RefreshCw} label="Recargar" onClick={() => { repos.reload(); clones.reload(); }} />
        </div>
        <div className="flex-1 overflow-y-auto p-1">
          {repos.loading && !repos.data && <div className="p-3 text-xs text-muted">Cargando repositorios…</div>}
          {list.map((r) => (
            <button key={r.id} type="button" onClick={() => go({ view: "github", arg: r.full_name })}
              className={cx("z-press w-full text-left rounded-z px-2 py-1.5 mb-0.5", r.full_name === selected ? "bg-surface-2" : "hover:bg-surface")}>
              <div className="flex items-center gap-1.5 text-[13px] text-fg">
                <span className="truncate">{r.name}</span>
                {r.private && <Lock size={11} className="text-faint shrink-0" aria-label="privado" />}
                {clones.data?.[r.full_name.toLowerCase()] && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-ok shrink-0" title="Copia local en este PC" />}
              </div>
              <div className="text-[11px] text-faint truncate">{[r.owner.login, r.language, relTime(r.pushed_at)].filter(Boolean).join(" · ")}</div>
            </button>
          ))}
        </div>
      </div>
    } right={repo ? <Repo key={repo.full_name} repo={repo} local={clones.data?.[repo.full_name.toLowerCase()]} onCloned={clones.reload} />
      : <Empty icon={FolderGit2} title={repos.loading ? "Cargando…" : "Elige un repositorio"} />} />
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const go = useUi((s) => s.go);
  const [token, setToken] = useState("");
  const save = async () => {
    try { await app.platform.secretSet("github_token", token.trim()); await invoke("gh_reset"); setToken(""); onDone(); } catch (e) { reportError(e); }
  };
  return (
    <Empty icon={FolderGit2} title="Conecta tu cuenta de GitHub">
      <p>Zinc usa tu sesión de <b>GitHub CLI</b> (<code>gh</code>). Pulsa el botón, sigue los pasos en la terminal y vuelve aquí.</p>
      <div className="flex justify-center gap-2 my-3">
        <Button variant="primary" onClick={() => go({ view: "terminal", arg: "gh-login" })}>Iniciar sesión en la terminal</Button>
        <Button onClick={async () => { await invoke("gh_reset"); onDone(); }}>Ya he iniciado sesión</Button>
      </div>
      <p className="text-faint">O pega un token personal (se guarda en el Administrador de credenciales de Windows):</p>
      <div className="flex gap-2 mt-2">
        <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" className="flex-1 h-7 text-xs" />
        <Button size="sm" disabled={!token.trim()} onClick={() => void save()}>Guardar</Button>
      </div>
    </Empty>
  );
}

function Repo({ repo, local, onCloned }: { repo: J; local?: string; onCloned: () => void }) {
  const go = useUi((s) => s.go);
  const toast = useUi((s) => s.toast);
  const [tab, setTab] = useState<Tab>(local ? "changes" : "code");
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState(0);
  const [refresh, setRefresh] = useState(0); // bumps commits after a push

  const work = async () => {
    setBusy(true);
    try {
      const dir = local ?? (toast(`Clonando ${repo.full_name}…`), await invoke<string>("git_clone", { fullName: repo.full_name }));
      if (!local) onCloned();
      go({ view: "terminal", arg: "repo", id: dir });
    } catch (e) { reportError(e); } finally { setBusy(false); }
  };
  const pull = async () => {
    if (!local) return;
    setBusy(true);
    try { await invoke("git_pull", { dir: local }); toast("Cambios traídos de GitHub", "success"); setRefresh((n) => n + 1); } catch (e) { reportError(e); } finally { setBusy(false); }
  };

  const tabs: { value: Tab; label: string }[] = [
    { value: "code", label: "Código" },
    ...(local ? [{ value: "changes" as Tab, label: changes ? `Cambios (${changes})` : "Cambios" }] : []),
    { value: "commits", label: "Commits" },
    { value: "issues", label: "Issues" },
    { value: "pulls", label: "Pull requests" },
    { value: "releases", label: "Releases" },
  ];

  return (
    <div className="flex flex-col h-full min-h-0">
      <Header title={<span className="flex items-center gap-2">{repo.full_name}<Badge>{repo.private ? "Privado" : "Público"}</Badge></span>} sub={repo.description ?? undefined}>
        {local && <IconButton icon={FolderOpen} label="Abrir la carpeta" onClick={() => void openPath(local).catch(reportError)} />}
        {local && <IconButton icon={ArrowDownToLine} label="Traer cambios de GitHub (pull)" onClick={() => void pull()} disabled={busy} />}
        <IconButton icon={ExternalLink} label="Abrir en github.com" onClick={() => void openUrl(repo.html_url)} />
        <Button size="sm" variant="primary" icon={Sparkles} disabled={busy} onClick={() => void work()}>{local ? "Trabajar con IA" : "Clonar y trabajar con IA"}</Button>
      </Header>
      <div className="px-4 py-2 border-b border-line shrink-0"><Segmented value={tab} onChange={setTab} options={tabs} /></div>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {tab === "code" && <Code repo={repo} />}
        {/* Mounted while local so the counter in the tab stays live. */}
        {local && <div className={tab === "changes" ? "h-full" : "hidden"}><Changes dir={local} active={tab === "changes"} onCount={setChanges} onPushed={() => setRefresh((n) => n + 1)} /></div>}
        {tab === "commits" && <Commits repo={repo} refresh={refresh} />}
        {tab === "issues" && <Issues repo={repo} kind="issues" />}
        {tab === "pulls" && <Issues repo={repo} kind="pulls" />}
        {tab === "releases" && <Releases repo={repo} />}
      </div>
    </div>
  );
}

// ---------- Código ----------
function Code({ repo }: { repo: J }) {
  const [path, setPath] = useState("");
  const [file, setFile] = useState<string | null>(null);
  const base = `/repos/${repo.full_name}/contents`;
  const ref = `?ref=${encodeURIComponent(repo.default_branch)}`;
  const dir = useAsync(() => gh<J[] | J>(`${base}/${enc(path)}${ref}`), [path]);
  const entries = Array.isArray(dir.data) ? [...dir.data].sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1)) : [];
  const readme = entries.find((e) => /^readme(\.md|\.markdown|\.txt)?$/i.test(e.name));
  const crumbs = path ? path.split("/") : [];

  return (
    <div className="p-4 max-w-5xl">
      <div className="flex items-center gap-1 text-[13px] mb-2 flex-wrap">
        <button type="button" className="text-accent hover:underline" onClick={() => { setPath(""); setFile(null); }}>{repo.name}</button>
        {crumbs.map((c, i) => (
          <span key={i} className="flex items-center gap-1"><ChevronRight size={12} className="text-faint" />
            <button type="button" className="text-accent hover:underline" onClick={() => { setPath(crumbs.slice(0, i + 1).join("/")); setFile(null); }}>{c}</button></span>
        ))}
        {file && <span className="flex items-center gap-1"><ChevronRight size={12} className="text-faint" />{file.split("/").pop()}</span>}
      </div>
      {file ? <FileView repo={repo} path={file} /> : (
        <>
          <div className="rounded-z border border-line overflow-hidden">
            {dir.loading && <div className="p-3 text-xs text-muted">Cargando…</div>}
            {dir.error != null && <div className="p-3 text-xs text-danger">{String(dir.error)}</div>}
            {entries.map((e) => (
              <button key={e.path} type="button" onClick={() => (e.type === "dir" ? setPath(e.path) : setFile(e.path))}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-[13px] text-left border-b border-line last:border-0 hover:bg-surface">
                {e.type === "dir" ? <Folder size={14} className="text-accent shrink-0" /> : <File size={14} className="text-faint shrink-0" />}
                <span className="truncate">{e.name}</span>
              </button>
            ))}
          </div>
          {readme && <div className="mt-4 rounded-z border border-line p-5"><FileView repo={repo} path={readme.path} bare /></div>}
        </>
      )}
    </div>
  );
}

function FileView({ repo, path, bare }: { repo: J; path: string; bare?: boolean }) {
  const f = useAsync(() => gh<string>(`/repos/${repo.full_name}/contents/${enc(path)}?ref=${encodeURIComponent(repo.default_branch)}`, { raw: true }), [path]);
  if (f.loading) return <div className="text-xs text-muted">Cargando…</div>;
  if (f.error != null) return <div className="text-xs text-danger">{String(f.error)}</div>;
  const text = f.data ?? "";
  if (text.includes("\u0000")) return <div className="text-xs text-muted">Archivo binario: ábrelo en github.com.</div>;
  if (/\.(md|markdown)$/i.test(path)) return <Markdown text={text} className={bare ? "" : "rounded-z border border-line p-5"} />;
  const lines = text.replace(/\n$/, "").split("\n");
  return (
    <div className="rounded-z border border-line overflow-auto font-mono text-[12px] leading-[18px]">
      <table className="border-collapse"><tbody>
        {lines.map((l, i) => (
          <tr key={i}><td className="select-none text-right pr-3 pl-3 text-faint align-top">{i + 1}</td><td className="pr-4 whitespace-pre">{l}</td></tr>
        ))}
      </tbody></table>
    </div>
  );
}

// ---------- Cambios (local clone) ----------
function Changes({ dir, active, onCount, onPushed }: { dir: string; active: boolean; onCount: (n: number) => void; onPushed: () => void }) {
  const toast = useUi((s) => s.toast);
  const [st, setSt] = useState<GitStatus | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [diff, setDiff] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try { const s = parseStatus(await invoke<string>("git_status", { dir })); setSt(s); onCount(s.files.length); } catch (e) { setSt(null); reportError(e); }
  };
  // Live while the AI works: poll every 2 s while the tab is visible (git status is cheap).
  useEffect(() => {
    void load();
    if (!active) return;
    const t = setInterval(() => { if (!document.hidden) void load(); }, 2000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir, active]);
  const file = st?.files.find((f) => f.path === open);
  useEffect(() => {
    if (!file) { setDiff(""); return; }
    invoke<string>("git_diff", { dir, file: file.path, untracked: file.untracked }).then(setDiff, (e) => setDiff(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, st]);

  const act = async (what: "commit" | "push") => {
    setBusy(true);
    try {
      if (what === "commit") { await invoke("git_commit", { dir, message: msg }); setMsg(""); setOpen(null); toast("Commit hecho", "success"); }
      else { await invoke("git_push", { dir }); toast("Subido a GitHub", "success"); onPushed(); }
      await load();
    } catch (e) { reportError(e); } finally { setBusy(false); }
  };

  if (!st) return <div className="p-4 text-xs text-muted">Leyendo la copia local…</div>;
  return (
    <div className="p-4 max-w-5xl flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs text-muted">
        <GitCommitHorizontal size={14} /> Rama <b className="text-fg">{st.branch}</b>
        {st.ahead > 0 && <Badge tone="accent">{st.ahead} sin subir</Badge>}
        {st.behind > 0 && <Badge tone="warn">{st.behind} por traer</Badge>}
        <span className="truncate text-faint" title={dir}>· {dir}</span>
        <Button size="sm" className="ml-auto" icon={ArrowUpFromLine} disabled={busy || (st.ahead === 0 && st.upstream !== null)} onClick={() => void act("push")}>
          Push{st.ahead ? ` (${st.ahead})` : ""}
        </Button>
      </div>
      {st.files.length === 0 ? (
        <Empty icon={Sparkles} title="Sin cambios">Pulsa «Trabajar con IA» y pide a Claude lo que quieras cambiar: aquí verás cada archivo que toque.</Empty>
      ) : (
        <>
          <div className="rounded-z border border-line overflow-hidden">
            {st.files.map((f) => {
              const k = changeKind(f.code);
              return (
                <div key={f.path} className="border-b border-line last:border-0">
                  <button type="button" onClick={() => setOpen(open === f.path ? null : f.path)}
                    className={cx("w-full flex items-center gap-2 px-3 py-1.5 text-[13px] text-left hover:bg-surface", open === f.path && "bg-surface")}>
                    <span className={cx("w-4 text-center font-mono text-[11px] font-semibold", TONE[k.tone])} title={k.label}>{k.letter}</span>
                    <span className="truncate font-mono text-[12px]">{f.path}</span>
                  </button>
                  {open === f.path && <Diff patch={diff} />}
                </div>
              );
            })}
          </div>
          <div className="flex gap-2 items-end">
            <TextArea value={msg} onChange={(e) => setMsg(e.target.value)} rows={2} placeholder="Mensaje del commit (qué has cambiado)" className="flex-1 text-[13px]"
              onKeyDown={(e) => { if (e.key === "Enter" && e.ctrlKey && msg.trim()) void act("commit"); }} />
            <Button variant="primary" disabled={busy || !msg.trim()} onClick={() => void act("commit")}>Commit</Button>
          </div>
        </>
      )}
    </div>
  );
}

function Diff({ patch }: { patch: string }) {
  const lines = useMemo(() => diffLines(patch), [patch]);
  if (!patch) return <div className="px-3 py-2 text-xs text-faint">Sin diferencias de texto.</div>;
  return (
    <div className="overflow-auto font-mono text-[12px] leading-[18px] border-t border-line max-h-[520px]">
      {lines.map((l, i) => (
        <div key={i} className={cx("px-3 whitespace-pre",
          l.kind === "add" && "bg-ok/10 text-ok", l.kind === "del" && "bg-danger/10 text-danger",
          l.kind === "hunk" && "bg-accent/10 text-accent", l.kind === "meta" && "text-faint")}>{l.text || " "}</div>
      ))}
    </div>
  );
}

// ---------- Commits ----------
function Commits({ repo, refresh }: { repo: J; refresh: number }) {
  const list = useAsync(() => gh<J[]>(`/repos/${repo.full_name}/commits?per_page=40`), [refresh]);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="p-4 max-w-5xl">
      {list.loading && !list.data && <div className="text-xs text-muted">Cargando…</div>}
      {list.error != null && <div className="text-xs text-danger">{String(list.error)}</div>}
      <div className="rounded-z border border-line overflow-hidden">
        {list.data?.map((c) => (
          <div key={c.sha} className="border-b border-line last:border-0">
            <button type="button" onClick={() => setOpen(open === c.sha ? null : c.sha)} className="w-full text-left px-3 py-2 hover:bg-surface">
              <div className="text-[13px] truncate">{c.commit.message.split("\n")[0]}</div>
              <div className="text-[11px] text-faint">{c.author?.login ?? c.commit.author?.name} · {relTime(c.commit.author?.date)} · <span className="font-mono">{c.sha.slice(0, 7)}</span></div>
            </button>
            {open === c.sha && <CommitFiles repo={repo} sha={c.sha} />}
          </div>
        ))}
      </div>
    </div>
  );
}

function CommitFiles({ repo, sha }: { repo: J; sha: string }) {
  const c = useAsync(() => gh(`/repos/${repo.full_name}/commits/${sha}`), [sha]);
  if (c.loading) return <div className="px-3 py-2 text-xs text-muted">Cargando cambios…</div>;
  if (c.error != null) return <div className="px-3 py-2 text-xs text-danger">{String(c.error)}</div>;
  return (
    <div className="border-t border-line">
      {(c.data?.files as J[] | undefined)?.map((f) => (
        <div key={f.filename}>
          <div className="px-3 py-1 text-[12px] font-mono bg-surface flex gap-2">
            <span className="truncate">{f.filename}</span>
            <span className="ml-auto text-ok">+{f.additions}</span><span className="text-danger">−{f.deletions}</span>
          </div>
          <Diff patch={f.patch ?? ""} />
        </div>
      ))}
    </div>
  );
}

// ---------- Issues / PRs ----------
function Issues({ repo, kind }: { repo: J; kind: "issues" | "pulls" }) {
  const [state, setState] = useState<"open" | "closed">("open");
  const list = useAsync(() => gh<J[]>(`/repos/${repo.full_name}/${kind}?state=${state}&per_page=50`), [kind, state]);
  const [open, setOpen] = useState<number | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const items = (list.data ?? []).filter((i) => kind === "pulls" || !i.pull_request);
  const Icon = kind === "pulls" ? GitPullRequest : CircleDot;
  return (
    <div className="p-4 max-w-5xl">
      <div className="flex items-center gap-2 mb-2">
        <Segmented value={state} onChange={setState} options={[{ value: "open", label: "Abiertas" }, { value: "closed", label: "Cerradas" }]} />
        {kind === "issues" && <Button size="sm" className="ml-auto" onClick={() => setNewOpen((v) => !v)}>Nueva issue</Button>}
      </div>
      {newOpen && <NewIssue repo={repo} onDone={() => { setNewOpen(false); list.reload(); }} />}
      {list.loading && !list.data && <div className="text-xs text-muted">Cargando…</div>}
      {list.error != null && <div className="text-xs text-danger">{String(list.error)}</div>}
      {!list.loading && items.length === 0 && <Empty icon={Icon} title={kind === "pulls" ? "No hay pull requests" : "No hay issues"} />}
      <div className="rounded-z border border-line overflow-hidden empty:hidden">
        {items.map((i) => (
          <div key={i.id} className="border-b border-line last:border-0">
            <button type="button" onClick={() => setOpen(open === i.number ? null : i.number)} className="w-full text-left px-3 py-2 hover:bg-surface flex gap-2">
              <Icon size={15} className={cx("mt-0.5 shrink-0", i.state === "open" ? "text-ok" : "text-accent")} />
              <div className="min-w-0">
                <div className="text-[13px]">{i.title} {(i.labels as J[]).map((l) => <Badge key={l.id}>{l.name}</Badge>)}</div>
                <div className="text-[11px] text-faint">#{i.number} · {i.user?.login} · {relTime(i.created_at)}{i.comments ? ` · ${i.comments} comentarios` : ""}</div>
              </div>
            </button>
            {open === i.number && (
              <div className="px-4 pb-3 pl-9">
                {i.body ? <Markdown text={i.body} /> : <div className="text-xs text-faint">Sin descripción.</div>}
                <Button size="sm" icon={ExternalLink} className="mt-2" onClick={() => void openUrl(i.html_url)}>Abrir en github.com</Button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function NewIssue({ repo, onDone }: { repo: J; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try { await gh(`/repos/${repo.full_name}/issues`, { method: "POST", body: { title: title.trim(), body } }); useUi.getState().toast("Issue creada", "success"); onDone(); }
    catch (e) { reportError(e); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-z border border-line p-3 mb-3 flex flex-col gap-2">
      <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Título" className="h-7 text-[13px]" />
      <TextArea value={body} onChange={(e) => setBody(e.target.value)} rows={4} placeholder="Descripción (Markdown)" className="text-[13px]" />
      <div className="flex justify-end"><Button size="sm" variant="primary" disabled={busy || !title.trim()} onClick={() => void create()}>Crear issue</Button></div>
    </div>
  );
}

// ---------- Releases ----------
function Releases({ repo }: { repo: J }) {
  const list = useAsync(() => gh<J[]>(`/repos/${repo.full_name}/releases?per_page=20`), []);
  return (
    <div className="p-4 max-w-5xl flex flex-col gap-3">
      {list.loading && <div className="text-xs text-muted">Cargando…</div>}
      {list.error != null && <div className="text-xs text-danger">{String(list.error)}</div>}
      {!list.loading && list.data?.length === 0 && <Empty icon={Tag} title="Sin releases" />}
      {list.data?.map((r, i) => (
        <div key={r.id} className="rounded-z border border-line p-4">
          <div className="flex items-center gap-2">
            <Tag size={14} className="text-accent" /><b className="text-[14px]">{r.name || r.tag_name}</b>
            {i === 0 && !r.prerelease && <Badge tone="ok">Última</Badge>}{r.prerelease && <Badge tone="warn">Pre-release</Badge>}
            <span className="ml-auto text-[11px] text-faint">{r.tag_name} · {relTime(r.published_at)}</span>
          </div>
          {r.body && <Markdown text={r.body} className="mt-2" />}
          {(r.assets as J[]).length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {(r.assets as J[]).map((a) => <Badge key={a.id} title={a.name}>{a.name} · {a.download_count} descargas</Badge>)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

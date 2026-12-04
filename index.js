/**
 * Git graph — Host half.
 *
 * Serves read-only repository data (the repositories under the session folder,
 * branches, the commit log with parents, and the working tree status) to the
 * browser half over one same-origin route on `ctx.webServer`. Nothing is
 * written to the repository: every command is a read (`rev-parse`,
 * `for-each-ref`, `log`, `status`, `diff`, `show`) and runs with optional locks
 * disabled.
 *
 * The command set and the "uncommitted changes" row follow the behaviour of
 * mhutchie/vscode-git-graph (MIT); the implementation here is original.
 */
import { execFile } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'

/** Route prefix owned by this plugin. */
const ROUTE = '/git-graph'
/** One git command may run this long before the request fails. */
const GIT_TIMEOUT_MS = 20_000
/** A remote fetch may take longer than a local read. */
const FETCH_TIMEOUT_MS = 60_000
/** Largest stdout/stderr buffer one git command may produce. */
const MAX_BUFFER_BYTES = 64 * 1024 * 1024
/** Commit fields, each terminated by a unit separator; records end with RS. */
const LOG_FORMAT = '%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1e'
/** Commit detail fields are NUL-separated; the body is last. */
const DETAIL_FORMAT = '%H%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%s%x00%b'
/** Ref fields are NUL-separated inside one newline-terminated line. */
const REF_FORMAT = '%(refname)%00%(objectname)%00%(*objectname)%00%(refname:short)%00%(upstream:short)%00%(upstream:track)%00%(HEAD)%00%(objecttype)%00%(symref)'
/** Cached data is reused for this long unless the caller asks for a fresh read. */
const CACHE_TTL_MS = 1_500
/** At most this many repository responses stay cached. */
const CACHE_LIMIT = 24
/** Repositories are discovered this deep below the session folder. */
const REPO_SCAN_DEPTH = 3
/** At most this many directories one discovery request visits. */
const REPO_SCAN_LIMIT = 400
/** At most this many repositories one discovery request reports. */
const REPO_LIMIT = 64
/** Directory names never searched for repositories. */
const REPO_SCAN_SKIP = new Set([
  'node_modules', '.git', '.hg', '.svn', '.idea', '.vscode', '.venv',
  'venv', '__pycache__', '.cache', '.next', '.nuxt', 'dist', 'build',
  'out', 'target', 'vendor', 'coverage',
])
/** How many repositories report their working-tree counts at once. */
const OVERVIEW_CONCURRENCY = 4
/** One working-tree read for the overview may take this long. */
const OVERVIEW_TIMEOUT_MS = 8_000

/** Short-lived response cache keyed by the request parameters. */
const cache = new Map()

/**
 * Child-process environment for git: no prompts, no pagers, no ambient
 * repository pointers that would redirect the command to another repository.
 * @returns {Record<string, string | undefined>}
 */
function gitEnvironment() {
  const env = {
    ...process.env,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'Never',
    GIT_PAGER: 'cat',
    PAGER: 'cat',
  }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  delete env.GIT_INDEX_FILE
  return env
}

/**
 * Decode a captured stream.
 * @param {Buffer | string | null | undefined} value - captured output.
 * @returns {string}
 */
function text(value) {
  if (typeof value === 'string') return value
  if (Buffer.isBuffer(value)) return value.toString('utf8')
  return ''
}

/**
 * Run one git command and resolve its outcome instead of rejecting.
 * @param {string} cwd - working directory for git.
 * @param {string[]} args - git arguments after the executable.
 * @param {AbortSignal | undefined} signal - cancels the child process.
 * @param {number} [timeout] - milliseconds before the child is killed.
 * @returns {Promise<{ code: number, stdout: string, stderr: string, aborted: boolean, missing: boolean }>}
 */
function runGit(cwd, args, signal, timeout = GIT_TIMEOUT_MS) {
  return new Promise(resolveRun => {
    let settled = false
    const finish = outcome => {
      if (settled) return
      settled = true
      resolveRun(outcome)
    }
    try {
      execFile('git', args, {
        cwd,
        env: gitEnvironment(),
        timeout,
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true,
        encoding: 'buffer',
        signal,
      }, (error, stdout, stderr) => {
        const aborted = error !== null && (error.name === 'AbortError' || error.code === 'ABORT_ERR')
        const missing = error !== null && error.code === 'ENOENT'
        finish({
          code: error === null ? 0 : typeof error.code === 'number' ? error.code : 1,
          stdout: text(stdout),
          stderr: missing ? 'git executable not found on PATH' : text(stderr),
          aborted,
          missing,
        })
      })
    } catch (error) {
      finish({
        code: 1,
        stdout: '',
        stderr: error instanceof Error ? error.message : String(error),
        aborted: false,
        missing: false,
      })
    }
  })
}

/**
 * Add the config overrides every read shares.
 * @param {string[]} args - subcommand and its arguments.
 * @returns {string[]}
 */
function configured(args) {
  return ['-c', 'core.quotepath=false', '-c', 'log.showSignature=false', '-c', 'color.ui=false', ...args]
}

/**
 * Reduce git's stderr to its primary diagnostic.
 * @param {string} stderr - captured stderr.
 * @returns {string}
 */
function cleanError(stderr) {
  const lines = String(stderr).split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (lines.length === 0) return ''
  const primary = lines.find(line => /^(fatal|error):/i.test(line))
  const line = primary !== undefined ? primary : lines[0]
  return line.replace(/^(fatal|error|warning):\s*/i, '')
}

/**
 * Parse a status letter into a stable lowercase kind.
 * @param {string} letter - one porcelain status character.
 * @returns {string}
 */
function statusKind(letter) {
  switch (letter) {
    case 'M': return 'modified'
    case 'A': return 'added'
    case 'D': return 'deleted'
    case 'R': return 'renamed'
    case 'C': return 'copied'
    case 'T': return 'typechange'
    case 'U': return 'unmerged'
    case '?': return 'untracked'
    default: return 'changed'
  }
}

/**
 * Split one porcelain v2 record into its fixed fields and path.
 * @param {string} record - record without its leading kind and space.
 * @param {number} fieldCount - fixed fields before the path.
 * @returns {{ xy: string, fields: string[], path: string } | undefined}
 */
function splitRecord(record, fieldCount) {
  const xy = record.slice(0, 2)
  const rest = record.slice(3)
  const fields = rest.split(' ')
  const path = fields.slice(fieldCount).join(' ')
  return { xy, fields, path }
}

/**
 * Parse `git status --porcelain=v2 --branch -z`.
 * @param {string} output - NUL-terminated records.
 * @returns {{ branch: { head: string | null, oid: string | null, upstream: string | null, ahead: number, behind: number, detached: boolean }, entries: object[], counts: object }}
 */
function parseStatus(output) {
  const records = output.split('\u0000')
  const entries = []
  const branch = { head: null, oid: null, upstream: null, ahead: 0, behind: 0, detached: false }
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]
    if (!record) continue
    if (record.startsWith('# branch.oid ')) {
      branch.oid = record.slice('# branch.oid '.length).trim() || null
      continue
    }
    if (record.startsWith('# branch.head ')) {
      const value = record.slice('# branch.head '.length).trim()
      if (value === '(detached)' || value === '') {
        branch.detached = true
        branch.head = null
      } else {
        branch.head = value
      }
      continue
    }
    if (record.startsWith('# branch.upstream ')) {
      branch.upstream = record.slice('# branch.upstream '.length).trim() || null
      continue
    }
    if (record.startsWith('# branch.ab ')) {
      const match = /\+(\d+)\s+-(\d+)/.exec(record)
      if (match !== null) {
        branch.ahead = Number(match[1])
        branch.behind = Number(match[2])
      }
      continue
    }
    if (record.startsWith('# ')) continue

    if (record.startsWith('1 ')) {
      const parsed = splitRecord(record.slice(2), 6)
      if (parsed === undefined || parsed.path === '') continue
      const x = parsed.xy.slice(0, 1)
      const y = parsed.xy.slice(1, 2)
      entries.push({
        path: parsed.path,
        origPath: null,
        x,
        y,
        kind: 'tracked',
        indexKind: statusKind(x),
        worktreeKind: statusKind(y),
      })
      continue
    }
    if (record.startsWith('2 ')) {
      const parsed = splitRecord(record.slice(2), 7)
      if (parsed === undefined || parsed.path === '') continue
      const x = parsed.xy.slice(0, 1)
      const y = parsed.xy.slice(1, 2)
      const origPath = records[index + 1] || null
      index += 1
      entries.push({
        path: parsed.path,
        origPath,
        x,
        y,
        kind: 'tracked',
        indexKind: statusKind(x),
        worktreeKind: statusKind(y),
      })
      continue
    }
    if (record.startsWith('u ')) {
      const parsed = splitRecord(record.slice(2), 8)
      if (parsed === undefined || parsed.path === '') continue
      const x = parsed.xy.slice(0, 1)
      const y = parsed.xy.slice(1, 2)
      entries.push({
        path: parsed.path,
        origPath: null,
        x,
        y,
        kind: 'conflicted',
        indexKind: statusKind(x),
        worktreeKind: statusKind(y),
      })
      continue
    }
    if (record.startsWith('? ')) {
      entries.push({
        path: record.slice(2),
        origPath: null,
        x: '?',
        y: '?',
        kind: 'untracked',
        indexKind: 'untracked',
        worktreeKind: 'untracked',
      })
    }
  }
  const counts = { staged: 0, unstaged: 0, untracked: 0, conflicted: 0, total: entries.length }
  for (const entry of entries) {
    if (entry.kind === 'untracked') counts.untracked += 1
    else if (entry.kind === 'conflicted') counts.conflicted += 1
    else {
      if (entry.x !== '.' && entry.x !== '?') counts.staged += 1
      if (entry.y !== '.') counts.unstaged += 1
    }
  }
  return { branch, entries, counts }
}

/**
 * Parse `git diff --numstat -z` into path → counts.
 * @param {string} output - NUL-terminated records.
 * @returns {Map<string, { additions: number | null, deletions: number | null }>}
 */
function parseNumstat(output) {
  const parts = output.split('\u0000')
  const map = new Map()
  for (let index = 0; index < parts.length; index += 1) {
    const record = parts[index]
    if (!record) continue
    const firstTab = record.indexOf('\t')
    if (firstTab === -1) continue
    const secondTab = record.indexOf('\t', firstTab + 1)
    if (secondTab === -1) continue
    const additions = record.slice(0, firstTab)
    const deletions = record.slice(firstTab + 1, secondTab)
    let path = record.slice(secondTab + 1)
    if (path === '') {
      // Rename/copy form: the record ends after the second tab, then old and new paths follow.
      index += 1
      const oldPath = parts[index]
      index += 1
      path = parts[index] || oldPath || ''
    }
    if (path === '') continue
    map.set(path, {
      additions: additions === '-' ? null : Number(additions),
      deletions: deletions === '-' ? null : Number(deletions),
    })
  }
  return map
}

/**
 * Parse branch, remote, and tag refs and index them by commit hash.
 * @param {string} output - one newline-terminated record per ref.
 * @returns {{ heads: object[], remotes: object[], tags: object[], byHash: Map<string, object[]> }}
 */
function parseRefs(output) {
  const heads = []
  const remotes = []
  const tags = []
  const byHash = new Map()
  const push = ref => {
    const list = byHash.get(ref.hash)
    if (list === undefined) byHash.set(ref.hash, [ref])
    else list.push(ref)
  }
  for (const line of output.split(/\r?\n/)) {
    if (!line) continue
    const fields = line.split('\u0000')
    if (fields.length < 8) continue
    const refname = fields[0]
    const objectname = fields[1]
    const peeled = fields[2]
    const short = fields[3]
    const upstream = fields[4]
    const track = fields[5]
    const headMark = fields[6]
    const objecttype = fields[7]
    const symref = fields[8] || ''
    if (!refname || !objectname) continue
    if (refname.startsWith('refs/heads/')) {
      const aheadMatch = /ahead (\d+)/.exec(track)
      const behindMatch = /behind (\d+)/.exec(track)
      const ref = {
        name: short || refname.slice('refs/heads/'.length),
        type: 'head',
        hash: objectname,
        current: headMark === '*',
        upstream: upstream || null,
        ahead: aheadMatch === null ? 0 : Number(aheadMatch[1]),
        behind: behindMatch === null ? 0 : Number(behindMatch[1]),
      }
      heads.push(ref)
      push(ref)
      continue
    }
    if (refname.startsWith('refs/remotes/')) {
      // `origin/HEAD` is a symbolic alias, not another line in the graph.
      if (symref !== '' || short.endsWith('/HEAD')) continue
      const ref = { name: short || refname.slice('refs/remotes/'.length), type: 'remote', hash: objectname, current: false }
      remotes.push(ref)
      push(ref)
      continue
    }
    if (refname.startsWith('refs/tags/')) {
      const ref = {
        name: short || refname.slice('refs/tags/'.length),
        type: 'tag',
        hash: peeled || objectname,
        current: false,
        annotated: objecttype === 'tag',
      }
      tags.push(ref)
      push(ref)
    }
  }
  heads.sort((a, b) => (a.current === b.current ? a.name.localeCompare(b.name) : a.current ? -1 : 1))
  remotes.sort((a, b) => a.name.localeCompare(b.name))
  tags.sort((a, b) => a.name.localeCompare(b.name))
  for (const list of byHash.values()) {
    list.sort((a, b) => {
      const rank = ref => (ref.current ? 0 : ref.type === 'head' ? 1 : ref.type === 'tag' ? 2 : 3)
      return rank(a) - rank(b) || a.name.localeCompare(b.name)
    })
  }
  return { heads, remotes, tags, byHash }
}

/**
 * Parse the commit log records emitted with {@link LOG_FORMAT}.
 * @param {string} output - records separated by the record separator.
 * @returns {object[]}
 */
function parseLog(output) {
  const commits = []
  for (const raw of output.split('\u001e')) {
    const record = raw.replace(/^[\r\n]+/, '')
    if (!record) continue
    const fields = record.split('\u001f')
    if (fields.length < 6) continue
    const date = Number(fields[4])
    commits.push({
      hash: fields[0],
      parents: fields[1] === '' ? [] : fields[1].split(' '),
      author: fields[2],
      email: fields[3],
      date: Number.isFinite(date) ? date : 0,
      subject: fields[5],
    })
  }
  return commits
}

/**
 * Locate the repository that contains a directory.
 * @param {string} cwd - absolute directory.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<{ root: string } | { error: object }>}
 */
async function locateRepository(cwd, signal) {
  const result = await runGit(cwd, ['rev-parse', '--show-toplevel'], signal)
  if (result.aborted) return { error: { ok: false, code: 'cancelled', message: 'Cancelled' } }
  if (result.missing) {
    return { error: { ok: false, code: 'git-not-found', message: 'Git executable not found on PATH' } }
  }
  if (result.code !== 0) {
    return {
      error: {
        ok: false,
        code: 'not-a-repo',
        message: cleanError(result.stderr) || `Not a git repository: ${cwd}`,
      },
    }
  }
  const root = resolve(result.stdout.trim())
  if (!root) return { error: { ok: false, code: 'not-a-repo', message: `Not a git repository: ${cwd}` } }
  return { root }
}

/**
 * Whether a directory holds a Git working tree (a `.git` directory) or a
 * gitfile (a submodule or linked worktree).
 * @param {string} dir - absolute directory.
 * @returns {Promise<boolean>}
 */
async function hasGitEntry(dir) {
  try {
    const entry = await fsp.stat(join(dir, '.git'))
    return entry.isDirectory() || entry.isFile()
  } catch {
    return false
  }
}

/**
 * Describe the repositories a session folder can show: the repository that
 * contains it, plus the repositories in its subtree. The scan is bounded by
 * depth, visited directories, and reported repositories, never descends into a
 * repository it already found, and skips dependency and build directories.
 * @param {string} cwdInput - the Session's working directory.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<object>}
 */
async function discoverRepositories(cwdInput, signal) {
  const cwd = resolve(cwdInput)
  const key = `repos:${cwd}`
  const cached = cache.get(key)
  if (cached !== undefined && Date.now() - cached.time < CACHE_TTL_MS) return cached.value

  const located = await locateRepository(cwd, signal)
  if (located.error !== undefined && located.error.code !== 'not-a-repo') return located.error
  const containing = located.error === undefined ? located.root : null

  const roots = []
  const seen = new Set()
  const add = root => {
    if (roots.length >= REPO_LIMIT) return
    const absolute = resolve(root)
    const identity = process.platform === 'win32' ? absolute.toLowerCase() : absolute
    if (seen.has(identity)) return
    seen.add(identity)
    roots.push(absolute)
  }
  if (containing !== null) add(containing)

  const queue = [{ dir: cwd, depth: 0 }]
  let visited = 0
  while (queue.length > 0 && visited < REPO_SCAN_LIMIT && roots.length < REPO_LIMIT) {
    const current = queue.shift()
    if (current.depth > 0) {
      if (await hasGitEntry(current.dir)) {
        add(current.dir)
        continue
      }
    }
    if (current.depth >= REPO_SCAN_DEPTH) continue
    let entries
    try {
      entries = await fsp.readdir(current.dir, { withFileTypes: true })
    } catch {
      continue
    }
    visited += 1
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || REPO_SCAN_SKIP.has(entry.name.toLowerCase())) continue
      queue.push({ dir: join(current.dir, entry.name), depth: current.depth + 1 })
    }
  }

  const repos = roots.map(root => {
    const rel = relative(cwd, root).replace(/\\/g, '/')
    const inside = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
    const name = basename(root) || root
    return { root, name, rel, label: inside ? rel : name }
  })
  repos.sort((left, right) => {
    if (left.root === containing) return -1
    if (right.root === containing) return 1
    return left.label.localeCompare(right.label, undefined, { numeric: true })
  })
  const value = {
    ok: true,
    cwd,
    root: containing,
    repos,
    default: containing !== null ? containing : repos.length > 0 ? repos[0].root : null,
  }

  cache.set(key, { time: Date.now(), value })
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  return value
}

/**
 * Summarize one repository for the overview list: its branch and the counts of
 * working-tree changes.
 * @param {{ root: string }} repo - discovered repository.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<object>}
 */
async function summarizeRepository(repo, signal) {
  const result = await runGit(repo.root, configured([
    'status', '--porcelain=v2', '--branch', '--untracked-files=all', '-z',
  ]), signal, OVERVIEW_TIMEOUT_MS)
  if (result.aborted) return { ...repo, aborted: true }
  if (result.code !== 0) {
    return { ...repo, error: cleanError(result.stderr) || 'git status failed' }
  }
  const status = parseStatus(result.stdout)
  const counts = status.counts
  let created = counts.untracked
  let deleted = 0
  for (const entry of status.entries) {
    if (entry.kind !== 'tracked') continue
    if (entry.indexKind === 'deleted' || entry.worktreeKind === 'deleted') deleted += 1
    else if (entry.indexKind === 'added' || entry.worktreeKind === 'added') created += 1
  }
  const edited = Math.max(0, counts.total - created - deleted)
  return {
    ...repo,
    branch: status.branch.head,
    detached: status.branch.detached,
    upstream: status.branch.upstream,
    ahead: status.branch.ahead,
    behind: status.branch.behind,
    changes: { ...counts, created, edited, deleted },
  }
}

/**
 * Run one async worker over the items with a concurrency cap, keeping the order.
 * @param {object[]} items - work items.
 * @param {number} limit - parallel workers.
 * @param {(item: object) => Promise<object>} worker - per-item work.
 * @returns {Promise<object[]>}
 */
async function mapLimited(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  const run = async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await worker(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
  return results
}

/**
 * The repository overview: every repository the session folder exposes with
 * its branch and changed-file count, for the tab's repository list.
 * @param {URL} url - request URL.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<Response>}
 */
async function handleOverview(url, signal) {
  const cwd = directoryParameter(url.searchParams)
  if (cwd === undefined) return jsonResponse({ ok: false, code: 'bad-request', message: 'cwd must be an absolute directory' }, 400)
  const base = resolve(cwd)
  const key = `overview:${base}`
  const cached = cache.get(key)
  if (cached !== undefined && Date.now() - cached.time < CACHE_TTL_MS) return jsonResponse(cached.value)

  const listed = await discoverRepositories(base, signal)
  if (listed.ok !== true) return jsonResponse(listed)
  const repos = await mapLimited(listed.repos, OVERVIEW_CONCURRENCY, repo => summarizeRepository(repo, signal))
  if (signal !== undefined && signal.aborted) return jsonResponse({ ok: false, code: 'cancelled', message: 'Cancelled' })
  const value = { ok: true, cwd: listed.cwd, root: listed.root, default: listed.default, repos, at: Date.now() }

  cache.set(key, { time: Date.now(), value })
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  return jsonResponse(value)
}

/**
 * Collect the whole repository snapshot served to the browser.
 * @param {string} cwdInput - the Session's working directory.
 * @param {{ limit: number, branch: string | null, fresh: boolean }} options - request options.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<object>}
 */
async function collectRepository(cwdInput, options, signal) {
  const cwd = resolve(cwdInput)
  const key = JSON.stringify({ cwd, limit: options.limit, branch: options.branch })
  if (!options.fresh) {
    const cached = cache.get(key)
    if (cached !== undefined && Date.now() - cached.time < CACHE_TTL_MS) return cached.value
  }

  const located = await locateRepository(cwd, signal)
  if (located.error !== undefined) return { ...located.error, cwd }
  const root = located.root

  const [statusResult, refsResult, symbolicResult, headResult] = await Promise.all([
    runGit(root, configured(['status', '--porcelain=v2', '--branch', '--untracked-files=all', '-z']), signal),
    runGit(root, ['for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags'], signal),
    runGit(root, ['symbolic-ref', '--short', '-q', 'HEAD'], signal),
    runGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], signal),
  ])
  if (statusResult.aborted || refsResult.aborted || headResult.aborted) {
    return { ok: false, code: 'cancelled', message: 'Cancelled', cwd }
  }

  const status = parseStatus(statusResult.stdout)
  const refs = parseRefs(refsResult.stdout)
  const headHash = headResult.code === 0 ? headResult.stdout.trim() : null
  const branchName = symbolicResult.code === 0 ? symbolicResult.stdout.trim() : null
  const head = {
    hash: headHash,
    branch: branchName || status.branch.head,
    detached: branchName === null,
    upstream: status.branch.upstream,
    ahead: status.branch.ahead,
    behind: status.branch.behind,
  }

  // Validate a requested branch against the refs we know, then log its ancestry.
  let selectedRef = null
  if (options.branch) {
    const known = [...refs.heads, ...refs.remotes].find(ref => ref.name === options.branch)
    if (known !== undefined) selectedRef = known.type === 'head' ? `refs/heads/${known.name}` : `refs/remotes/${known.name}`
  }
  const logArgs = ['log', '--date-order', `--max-count=${options.limit + 1}`, `--format=${LOG_FORMAT}`]
  if (selectedRef !== null) {
    logArgs.push(selectedRef)
  } else {
    logArgs.push('--all')
    if (headHash !== null) logArgs.push('HEAD')
  }
  logArgs.push('--')
  const logResult = await runGit(root, configured(logArgs), signal)
  if (logResult.aborted) return { ok: false, code: 'cancelled', message: 'Cancelled', cwd }

  let commits = []
  if (logResult.code === 0) {
    commits = parseLog(logResult.stdout)
  } else if (headHash === null && /does not have any commits yet|unknown revision|bad revision/i.test(logResult.stderr)) {
    commits = []
  } else if (logResult.missing) {
    return { ok: false, code: 'git-not-found', message: 'Git executable not found on PATH', cwd }
  } else {
    return { ok: false, code: 'git-failed', message: cleanError(logResult.stderr) || 'git log failed', cwd, root }
  }

  const truncated = commits.length > options.limit
  const visible = truncated ? commits.slice(0, options.limit) : commits
  const withRefs = visible.map(commit => ({
    ...commit,
    isHead: commit.hash === headHash,
    refs: refs.byHash.get(commit.hash) || [],
  }))

  const [stagedStats, worktreeStats] = await Promise.all([
    runGit(root, configured(['diff', '--cached', '--numstat', '-z', '--']), signal),
    runGit(root, configured(['diff', '--numstat', '-z', '--']), signal),
  ])
  if (!stagedStats.aborted && !worktreeStats.aborted) {
    const stagedMap = parseNumstat(stagedStats.stdout)
    const worktreeMap = parseNumstat(worktreeStats.stdout)
    for (const entry of status.entries) {
      if (entry.kind === 'untracked') continue
      entry.stats = {
        staged: stagedMap.get(entry.path) || null,
        worktree: worktreeMap.get(entry.path) || null,
      }
    }
  }

  const value = {
    ok: true,
    cwd,
    repo: { root, name: basename(root) || root },
    head,
    refs: { heads: refs.heads, remotes: refs.remotes, tags: refs.tags },
    commits: withRefs,
    status: { branch: status.branch, entries: status.entries, counts: status.counts },
    truncated,
    limit: options.limit,
    fetchedAt: Date.now(),
  }

  cache.set(key, { time: Date.now(), value })
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  return value
}

/**
 * Answer a JSON body.
 * @param {object} body - JSON-serializable payload.
 * @param {number} status - HTTP status.
 * @returns {Response}
 */
function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

/**
 * Read a required directory parameter.
 * @param {URLSearchParams} params - request query.
 * @returns {string | undefined}
 */
function directoryParameter(params) {
  const cwd = params.get('cwd')
  if (typeof cwd !== 'string' || cwd.trim() === '' || !isAbsolute(cwd)) return undefined
  return cwd.trim()
}

/**
 * Resolve a repository-relative file path and refuse escapes.
 * @param {string} root - repository root.
 * @param {string} input - user-supplied path.
 * @returns {string | undefined} the absolute path, or undefined when it escapes.
 */
function containedPath(root, input) {
  const normalized = String(input).replace(/\\/g, '/').replace(/^\/+/, '')
  if (normalized === '' || normalized.includes('\u0000')) return undefined
  const absolute = resolve(root, normalized)
  const rel = relative(root, absolute)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return undefined
  return absolute
}

/**
 * Snapshot remote-tracking branches and tags so a fetch can report whether
 * anything actually changed.
 * @param {string} root - repository root.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<string | null>}
 */
async function readRemoteRefs(root, signal) {
  const result = await runGit(root, [
    'for-each-ref', '--format=%(refname) %(objectname)', 'refs/remotes', 'refs/tags',
  ], signal)
  return result.code === 0 ? result.stdout : null
}

/**
 * Fetch every remote and refresh the remote-tracking branches. This is the only
 * route that writes to the repository and uses the network; it never changes
 * the working tree, local branches, or `HEAD`.
 * @param {URL} url - request URL.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<Response>}
 */
async function handleFetch(url, signal) {
  const cwd = directoryParameter(url.searchParams)
  if (cwd === undefined) return jsonResponse({ ok: false, code: 'bad-request', message: 'cwd must be an absolute directory' }, 400)
  const located = await locateRepository(resolve(cwd), signal)
  if (located.error !== undefined) return jsonResponse(located.error)
  const before = await readRemoteRefs(located.root, signal)
  const result = await runGit(located.root, configured([
    'fetch', '--all', '--prune', '--no-recurse-submodules', '--quiet',
  ]), signal, FETCH_TIMEOUT_MS)
  if (result.aborted) return jsonResponse({ ok: false, code: 'cancelled', message: 'Cancelled' })
  if (result.missing) return jsonResponse({ ok: false, code: 'git-not-found', message: 'Git executable not found on PATH' })
  if (result.code !== 0) {
    return jsonResponse({ ok: false, code: 'fetch-failed', message: cleanError(result.stderr) || 'git fetch failed' })
  }
  const after = await readRemoteRefs(located.root, signal)
  const changed = before === null || after === null ? true : before !== after
  return jsonResponse({ ok: true, changed, at: Date.now() })
}

/**
 * The repository-list endpoint: which repositories the session folder exposes.
 * @param {URL} url - request URL.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<Response>}
 */
async function handleRepos(url, signal) {
  const cwd = directoryParameter(url.searchParams)
  if (cwd === undefined) return jsonResponse({ ok: false, code: 'bad-request', message: 'cwd must be an absolute directory' }, 400)
  return jsonResponse(await discoverRepositories(resolve(cwd), signal))
}

/**
 * The data endpoint.
 * @param {URL} url - request URL.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<Response>}
 */
async function handleData(url, signal) {
  const params = url.searchParams
  const cwd = directoryParameter(params)
  if (cwd === undefined) return jsonResponse({ ok: false, code: 'bad-request', message: 'cwd must be an absolute directory' }, 400)
  const limitRaw = Number(params.get('limit'))
  const limit = Number.isFinite(limitRaw) ? Math.min(2000, Math.max(20, Math.floor(limitRaw))) : 300
  const branch = params.get('branch')
  const fresh = params.get('fresh') === '1'
  const value = await collectRepository(cwd, { limit, branch: branch && branch !== '' ? branch : null, fresh }, signal)
  return jsonResponse(value)
}

/**
 * One commit's details.
 * @param {URL} url - request URL.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<Response>}
 */
async function handleCommit(url, signal) {
  const params = url.searchParams
  const cwd = directoryParameter(params)
  if (cwd === undefined) return jsonResponse({ ok: false, code: 'bad-request', message: 'cwd must be an absolute directory' }, 400)
  const hash = String(params.get('hash') || '').trim()
  if (!/^[0-9a-f]{4,64}$/i.test(hash)) return jsonResponse({ ok: false, code: 'bad-hash', message: 'Invalid commit hash' }, 400)
  const located = await locateRepository(resolve(cwd), signal)
  if (located.error !== undefined) return jsonResponse(located.error)
  const result = await runGit(located.root, configured(['show', '-s', '--no-color', '--format=' + DETAIL_FORMAT, hash, '--']), signal)
  if (result.aborted) return jsonResponse({ ok: false, code: 'cancelled', message: 'Cancelled' })
  if (result.code !== 0) return jsonResponse({ ok: false, code: 'git-failed', message: cleanError(result.stderr) || 'git show failed' })
  const fields = result.stdout.split('\u0000')
  if (fields.length < 10) return jsonResponse({ ok: false, code: 'git-failed', message: 'Unexpected git show output' })
  const [commitHash, parents, author, email, authorDate, committer, committerEmail, commitDate, subject, body] = fields
  const parentList = parents === '' ? [] : parents.split(' ')
  const fileInfo = await collectCommitFiles(located.root, commitHash, parentList[0] || null, signal)
  if (fileInfo.aborted) return jsonResponse({ ok: false, code: 'cancelled', message: 'Cancelled' })
  return jsonResponse({
    ok: true,
    commit: {
      hash: commitHash,
      parents: parentList,
      author,
      email,
      authorDate: Number(authorDate),
      committer,
      committerEmail,
      commitDate: Number(commitDate),
      subject,
      body: String(body).replace(/\s+$/, ''),
      files: fileInfo.files,
      filesTotal: fileInfo.total,
      filesTruncated: fileInfo.truncated,
      filesError: fileInfo.error || null,
    },
  })
}

/** Files listed on one commit card; a larger commit still reports the total. */
const MAX_COMMIT_FILES = 300

/**
 * List the files one commit changed against its first parent.
 * @param {string} root - repository root.
 * @param {string} hash - commit hash.
 * @param {string | null} parent - first parent hash, null for the root commit.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<{ files: object[], total: number, truncated: boolean, aborted?: boolean, error?: string }>}
 */
async function collectCommitFiles(root, hash, parent, signal) {
  const nameArgs = parent === null
    ? ['show', '--format=', '--name-status', '-M', hash, '--']
    : ['diff', '--name-status', '-M', parent, hash, '--']
  const nameResult = await runGit(root, configured(nameArgs), signal)
  if (nameResult.aborted) return { files: [], total: 0, truncated: false, aborted: true }
  if (nameResult.code !== 0) {
    return { files: [], total: 0, truncated: false, error: cleanError(nameResult.stderr) || 'git diff failed' }
  }
  const numArgs = parent === null
    ? ['show', '--format=', '--numstat', '-z', '-M', hash, '--']
    : ['diff', '--numstat', '-z', '-M', parent, hash, '--']
  const numResult = await runGit(root, configured(numArgs), signal)
  const stats = numResult.code === 0 ? parseNumstat(numResult.stdout) : new Map()
  const files = []
  for (const line of nameResult.stdout.split(/\r?\n/)) {
    if (!line) continue
    const parts = line.split('\t')
    if (parts.length < 2) continue
    const status = parts[0].slice(0, 1)
    const origPath = parts.length > 2 ? parts[1] : null
    const path = parts.length > 2 ? parts[2] : parts[1]
    if (!path) continue
    const stat = stats.get(path)
    files.push({
      path,
      origPath,
      status,
      additions: stat === undefined ? null : stat.additions,
      deletions: stat === undefined ? null : stat.deletions,
    })
  }
  return {
    files: files.slice(0, MAX_COMMIT_FILES),
    total: files.length,
    truncated: files.length > MAX_COMMIT_FILES,
  }
}

/**
 * One commit's patch against its first parent, or one file of it.
 * @param {URL} url - request URL.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<Response>}
 */
async function handleCommitDiff(url, signal) {
  const params = url.searchParams
  const cwd = directoryParameter(params)
  if (cwd === undefined) return jsonResponse({ ok: false, code: 'bad-request', message: 'cwd must be an absolute directory' }, 400)
  const hash = String(params.get('hash') || '').trim()
  if (!/^[0-9a-f]{4,64}$/i.test(hash)) return jsonResponse({ ok: false, code: 'bad-hash', message: 'Invalid commit hash' }, 400)
  const requestedPath = params.get('path')
  const located = await locateRepository(resolve(cwd), signal)
  if (located.error !== undefined) return jsonResponse(located.error)
  const root = located.root
  let relativePath = null
  if (typeof requestedPath === 'string' && requestedPath !== '') {
    const absolute = containedPath(root, requestedPath)
    if (absolute === undefined) return jsonResponse({ ok: false, code: 'bad-path', message: 'Path escapes the repository' }, 400)
    relativePath = relative(root, absolute).replace(/\\/g, '/')
  }
  const parentResult = await runGit(root, configured(['show', '-s', '--format=%P', hash, '--']), signal)
  if (parentResult.aborted) return jsonResponse({ ok: false, code: 'cancelled', message: 'Cancelled' })
  if (parentResult.code !== 0) {
    return jsonResponse({ ok: false, code: 'git-failed', message: cleanError(parentResult.stderr) || 'git show failed' })
  }
  const parent = parentResult.stdout.trim().split(/\s+/)[0] || null
  const args = parent === null
    ? ['show', '--format=', '--no-color', '--no-ext-diff', '--no-textconv', '-M', hash, '--']
    : ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', parent, hash, '--']
  if (relativePath !== null) args.push(relativePath)
  const result = await runGit(root, configured(args), signal)
  if (result.aborted) return jsonResponse({ ok: false, code: 'cancelled', message: 'Cancelled' })
  if (result.code !== 0) return jsonResponse({ ok: false, code: 'git-failed', message: cleanError(result.stderr) || 'git diff failed' })
  let diff = result.stdout
  let truncated = false
  if (diff.length > 500_000) {
    diff = diff.slice(0, 500_000)
    truncated = true
  }
  const binary = /^Binary files .* differ$/m.test(diff) || diff.includes('GIT binary patch')
  return jsonResponse({ ok: true, path: relativePath, diff, binary, truncated })
}

/**
 * The working-tree diff of one file, or the content of one untracked file.
 * @param {URL} url - request URL.
 * @param {AbortSignal | undefined} signal - cancels git.
 * @returns {Promise<Response>}
 */
async function handleDiff(url, signal) {
  const params = url.searchParams
  const cwd = directoryParameter(params)
  if (cwd === undefined) return jsonResponse({ ok: false, code: 'bad-request', message: 'cwd must be an absolute directory' }, 400)
  const path = params.get('path')
  if (typeof path !== 'string' || path === '') return jsonResponse({ ok: false, code: 'bad-request', message: 'path is required' }, 400)
  const staged = params.get('staged') === '1'
  const untracked = params.get('untracked') === '1'
  const located = await locateRepository(resolve(cwd), signal)
  if (located.error !== undefined) return jsonResponse(located.error)
  const root = located.root
  const absolute = containedPath(root, path)
  if (absolute === undefined) return jsonResponse({ ok: false, code: 'bad-path', message: 'Path escapes the repository' }, 400)

  if (untracked) {
    try {
      const stat = await fsp.stat(absolute)
      if (!stat.isFile()) return jsonResponse({ ok: false, code: 'not-a-file', message: 'Not a regular file' })
      if (stat.size > MAX_BUFFER_BYTES) return jsonResponse({ ok: false, code: 'too-large', message: 'File is too large to display' })
      const buffer = await fsp.readFile(absolute)
      if (buffer.includes(0)) return jsonResponse({ ok: true, diff: '', binary: true, truncated: false })
      const content = buffer.toString('utf8')
      const lines = content.split(/\r?\n/)
      const body = lines.map(line => `+${line}`).join('\n')
      return jsonResponse({ ok: true, path, diff: `--- /dev/null\n+++ b/${path}\n${body}`, binary: false, truncated: false })
    } catch (error) {
      return jsonResponse({ ok: false, code: 'read-failed', message: error instanceof Error ? error.message : String(error) })
    }
  }

  const relativePath = relative(root, absolute).replace(/\\/g, '/')
  const args = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', ...(staged ? ['--cached'] : []), '--', relativePath]
  const result = await runGit(root, configured(args), signal)
  if (result.aborted) return jsonResponse({ ok: false, code: 'cancelled', message: 'Cancelled' })
  if (result.code !== 0) return jsonResponse({ ok: false, code: 'git-failed', message: cleanError(result.stderr) || 'git diff failed' })
  let diff = result.stdout
  let truncated = false
  if (diff.length > 500_000) {
    diff = diff.slice(0, 500_000)
    truncated = true
  }
  const binary = /^Binary files .* differ$/m.test(diff) || diff.includes('GIT binary patch')
  return jsonResponse({ ok: true, path: relativePath, diff, binary, truncated })
}

/**
 * Host header spellings the bound loopback (or configured) listener answers.
 * A browser page served by this listener uses one of them; a DNS-rebound page
 * carries its own domain instead and is refused.
 * @param {{ host: string, port: number | undefined }} server - the Web server service.
 * @returns {Set<string>}
 */
function allowedHosts(server) {
  const names = new Set()
  const host = server.host
  const port = server.port
  if (typeof host !== 'string' || host === '' || port === undefined) return names
  names.add(host)
  if (host === '127.0.0.1' || host === '::1') {
    names.add('127.0.0.1')
    names.add('localhost')
    names.add('::1')
  }
  const hosts = new Set()
  for (const name of names) {
    hosts.add(`${name}:${port}`)
    if (name.includes(':')) hosts.add(`[${name}]:${port}`)
  }
  return hosts
}

/**
 * The single route resource for `/git-graph/*`.
 * @param {Request} request - Fetch request.
 * @param {import('@deepseek-ai/cordis').Context['webServer']} server - the Web server service owning the route.
 * @returns {Promise<Response>}
 */
async function handleRequest(request, server) {
  const url = new URL(request.url)
  const hosts = allowedHosts(server)
  const host = request.headers.get('host')
  if (host !== null && hosts.size > 0 && !hosts.has(host)) {
    return jsonResponse({ ok: false, code: 'forbidden', message: 'Unexpected Host header' }, 403)
  }
  const site = request.headers.get('sec-fetch-site')
  if (site !== null && site !== 'same-origin' && site !== 'none') {
    return jsonResponse({ ok: false, code: 'forbidden', message: 'Cross-origin request refused' }, 403)
  }
  try {
    if (url.pathname === `${ROUTE}/fetch`) return await handleFetch(url, request.signal)
    if (url.pathname === `${ROUTE}/repos`) return await handleRepos(url, request.signal)
    if (url.pathname === `${ROUTE}/overview`) return await handleOverview(url, request.signal)
    if (url.pathname === `${ROUTE}/data`) return await handleData(url, request.signal)
    if (url.pathname === `${ROUTE}/commit`) return await handleCommit(url, request.signal)
    if (url.pathname === `${ROUTE}/commit-diff`) return await handleCommitDiff(url, request.signal)
    if (url.pathname === `${ROUTE}/diff`) return await handleDiff(url, request.signal)
    return jsonResponse({ ok: false, code: 'not-found', message: 'Unknown git-graph endpoint' }, 404)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return jsonResponse({ ok: false, code: 'internal', message })
  }
}

/** Required Host services: the HTTP carrier this plugin adds its route to. */
export const inject = ['webServer']

/**
 * Register the repository-data route for this plugin's lifetime.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE,
    resource: request => handleRequest(request, ctx.webServer),
  }), 'git-graph: repository data route')
}

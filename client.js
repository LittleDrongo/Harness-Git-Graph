/**
 * Git graph — browser half.
 *
 * Registers one right-Sidebar tab type (`git-graph`), its guide card, an
 * optional shortcut, the tab body, and the tab-chip title. Repository data
 * comes from this plugin's Host route `/git-graph/*`; nothing is computed from
 * another plugin's DOM.
 *
 * The visual language follows mhutchie/vscode-git-graph (MIT): a lane-based
 * commit graph, coloured ref labels, and a dashed "uncommitted changes" node.
 * This module is an independent implementation written for the DSH slot API.
 */
window.__ModuleLoader__.load({
  id: '@local/git-graph',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { Fragment, useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'gitGraph'
    const ID = '@local/git-graph'
    const KIND = 'git-graph'
    const ROUTE = '/git-graph'
    const REFRESH_MS = 10_000
    const INITIAL_LIMIT = 300
    const LIMIT_STEP = 300
    const MAX_LIMIT = 2000
    // Must match `.gg-row` / `.gg-graph-cell` height, or lane lines break between rows.
    const ROW_H = 40
    const LANE_W = 15
    const GRAPH_PAD = 12

    /** The palette Git Graph ships with, reused for lane colours. */
    const LANE_COLORS = [
      '#0085d9', '#d9008f', '#00d90a', '#d98500', '#a300d9', '#ff0000',
      '#00d9cc', '#e138e8', '#85d900', '#dc5b23', '#6f24d6', '#ffcc00',
    ]

    const EN = {
      'type.label': 'Git graph',
      'guide.title': 'Git graph',
      'guide.description': 'Every branch, commits, and uncommitted changes',
      'shortcut.label': 'Open Git graph',
      'shortcut.noSession': 'Open a session with a working directory first',
      'repo.label': 'Repository',
      'repo.list': 'Repositories',
      'repo.all': 'All repositories',
      'repo.changes': 'Changed files',
      'repo.new': 'New files',
      'repo.edited': 'Edited files',
      'repo.deleted': 'Deleted files',
      'filter.label': 'Filter branches',
      'filter.all': 'All branches',
      'filter.heads': 'Local branches',
      'filter.remotes': 'Remote branches',
      'refresh': 'Refresh',
      'loading': 'Reading repository…',
      'noWorkspace': 'This session has no working directory.',
      'noWorkspaceHint': 'Open a workspace folder, then reopen this tab.',
      'notRepo': 'Not a Git repository',
      'notRepoHint': 'Run git init in this folder, or open a folder inside a repository or one that contains repositories.',
      'gitMissing': 'Git was not found on PATH',
      'gitMissingHint': 'Install Git and restart the harness.',
      'empty': 'No commits yet',
      'empty.filtered': 'No commits on this branch',
      'detached': 'Detached HEAD',
      'wip.title': 'Uncommitted changes',
      'wip.staged': 'Staged',
      'wip.unstaged': 'Unstaged',
      'wip.untracked': 'Untracked',
      'wip.conflicted': 'Conflicts',
      'wip.files': '{n} files',
      'wip.oneFile': '1 file',
      'ahead': '{n} ahead',
      'behind': '{n} behind',
      'ref.branch': 'branch',
      'ref.remote': 'remote branch',
      'ref.tag': 'tag',
      'parents': 'Parents',
      'message': 'Message',
      'diff.loading': 'Reading diff…',
      'diff.binary': 'Binary file — no text diff',
      'diff.empty': 'No changes to show',
      'diff.truncated': 'Diff truncated at 500 KB',
      'diff.moreLines': '… {n} more lines',
      'diff.untracked': 'Untracked file',
      'diff.label': 'Diff',
      'diff.expand': 'Expand diff',
      'diff.restore': 'Restore diff size',
      'back': 'Back',
      'detail.loading': 'Reading commit…',
      'detail.files': 'Files',
      'detail.noFiles': 'No file changes',
      'detail.showingFiles': 'Showing {shown} of {total} files',
      'detail.filesError': 'Could not list files: {message}',
      'detail.close': 'Close',
      'detail.groupFolders': 'Group by folders',
      'detail.flatList': 'Flat list',
      'more': 'Load more commits',
      'limit.reached': 'Commit limit reached',
      'truncated': 'Showing the first {n} commits',
      'refresh.failed': 'Could not refresh the repository',
      'fetch.failed': 'Could not update the remote branches',
      'fetch.done': 'Updated from the remotes',
      'commits.count': '{n} commits',
      'time.now': 'now',
      'time.minutes': '{n}m',
      'time.hours': '{n}h',
      'time.days': '{n}d',
      'error.title': 'Could not read the repository',
      'error.commit': 'Could not load this commit',
      'error.diff': 'Could not load this diff',
      'error.retry': 'Try again',
      'error.network': 'The request to the Host failed',
      'error.cancelled': 'Cancelled',
      'error.tooLarge': 'File is too large to display',
      'error.notFile': 'Not a regular file',
      'error.readFailed': 'Could not read the file',
      'emptyResponse': 'Empty response from the Host',
      'status.modified': 'Modified',
      'status.added': 'Added',
      'status.deleted': 'Deleted',
      'status.renamed': 'Renamed',
      'status.copied': 'Copied',
      'status.typechange': 'Type changed',
      'status.unmerged': 'Unmerged',
      'status.untracked': 'Untracked',
      'status.changed': 'Changed',
      'common.unknown': 'unknown',
    }

    const RU = {
      'type.label': 'Граф Git',
      'guide.title': 'Граф Git',
      'guide.description': 'Все ветки, коммиты и незакоммиченные изменения',
      'shortcut.label': 'Открыть граф Git',
      'shortcut.noSession': 'Сначала откройте сессию с рабочей папкой',
      'repo.label': 'Репозиторий',
      'repo.list': 'Репозитории',
      'repo.all': 'Все репозитории',
      'repo.changes': 'Изменённые файлы',
      'repo.new': 'Новые файлы',
      'repo.edited': 'Редактированные файлы',
      'repo.deleted': 'Удалённые файлы',
      'filter.label': 'Фильтр веток',
      'filter.all': 'Все ветки',
      'filter.heads': 'Локальные ветки',
      'filter.remotes': 'Удалённые ветки',
      'refresh': 'Обновить',
      'loading': 'Чтение репозитория…',
      'noWorkspace': 'У этой сессии нет рабочей папки.',
      'noWorkspaceHint': 'Откройте папку проекта и снова откройте эту вкладку.',
      'notRepo': 'Это не репозиторий Git',
      'notRepoHint': 'Выполните git init в этой папке или откройте папку внутри репозитория либо папку с репозиториями.',
      'gitMissing': 'Git не найден в PATH',
      'gitMissingHint': 'Установите Git и перезапустите DSH.',
      'empty': 'Коммитов пока нет',
      'empty.filtered': 'В этой ветке нет коммитов',
      'detached': 'Отсоединённый HEAD',
      'wip.title': 'Незакоммиченные изменения',
      'wip.staged': 'В индексе',
      'wip.unstaged': 'Не в индексе',
      'wip.untracked': 'Неотслеживаемые',
      'wip.conflicted': 'Конфликты',
      'wip.files': 'Файлов: {n}',
      'wip.oneFile': '1 файл',
      'ahead': 'Впереди: {n}',
      'behind': 'Позади: {n}',
      'ref.branch': 'ветка',
      'ref.remote': 'удалённая ветка',
      'ref.tag': 'тег',
      'parents': 'Родители',
      'message': 'Сообщение',
      'diff.loading': 'Чтение диффа…',
      'diff.binary': 'Бинарный файл — текстового диффа нет',
      'diff.empty': 'Изменений нет',
      'diff.truncated': 'Дифф обрезан на 500 КБ',
      'diff.moreLines': '… ещё строк: {n}',
      'diff.untracked': 'Неотслеживаемый файл',
      'diff.label': 'Дифф',
      'diff.expand': 'Развернуть дифф',
      'diff.restore': 'Вернуть размер диффа',
      'back': 'Назад',
      'detail.loading': 'Чтение коммита…',
      'detail.files': 'Файлы',
      'detail.noFiles': 'Файлы не изменены',
      'detail.showingFiles': 'Показаны {shown} из {total} файлов',
      'detail.filesError': 'Не удалось получить список файлов: {message}',
      'detail.close': 'Закрыть',
      'detail.groupFolders': 'Группировать по папкам',
      'detail.flatList': 'Плоский список',
      'more': 'Загрузить ещё коммиты',
      'limit.reached': 'Достигнут предел коммитов',
      'truncated': 'Показаны первые {n} коммитов',
      'refresh.failed': 'Не удалось обновить репозиторий',
      'fetch.failed': 'Не удалось обновить удалённые ветки',
      'fetch.done': 'Удалённые ветки обновлены',
      'commits.count': 'Коммитов: {n}',
      'time.now': 'сейчас',
      'time.minutes': '{n} мин',
      'time.hours': '{n} ч',
      'time.days': '{n} дн.',
      'error.title': 'Не удалось прочитать репозиторий',
      'error.commit': 'Не удалось загрузить коммит',
      'error.diff': 'Не удалось загрузить дифф',
      'error.retry': 'Попробовать снова',
      'error.network': 'Не удалось выполнить запрос к Host',
      'error.cancelled': 'Отменено',
      'error.tooLarge': 'Файл слишком велик для отображения',
      'error.notFile': 'Это не обычный файл',
      'error.readFailed': 'Не удалось прочитать файл',
      'emptyResponse': 'Пустой ответ от Host',
      'status.modified': 'Изменён',
      'status.added': 'Добавлен',
      'status.deleted': 'Удалён',
      'status.renamed': 'Переименован',
      'status.copied': 'Скопирован',
      'status.typechange': 'Сменился тип',
      'status.unmerged': 'Конфликт',
      'status.untracked': 'Неотслеживаемый',
      'status.changed': 'Изменён',
      'common.unknown': 'неизвестно',
    }

    const ZH = {
      'type.label': 'Git 图谱',
      'guide.title': 'Git 图谱',
      'guide.description': '所有分支、提交与未提交的更改',
      'shortcut.label': '打开 Git 图谱',
      'shortcut.noSession': '请先打开带工作目录的会话',
      'repo.label': '仓库',
      'repo.list': '仓库列表',
      'repo.all': '所有仓库',
      'repo.changes': '更改的文件',
      'repo.new': '新文件',
      'repo.edited': '已编辑文件',
      'repo.deleted': '已删除文件',
      'filter.label': '筛选分支',
      'filter.all': '所有分支',
      'filter.heads': '本地分支',
      'filter.remotes': '远程分支',
      'refresh': '刷新',
      'loading': '正在读取仓库…',
      'noWorkspace': '此会话没有工作目录。',
      'noWorkspaceHint': '打开工作区文件夹后重新打开此标签页。',
      'notRepo': '不是 Git 仓库',
      'notRepoHint': '在此文件夹运行 git init，或打开仓库内的文件夹，或包含仓库的文件夹。',
      'gitMissing': '未在 PATH 中找到 Git',
      'gitMissingHint': '安装 Git 后重启 DSH。',
      'empty': '还没有提交',
      'empty.filtered': '此分支没有提交',
      'detached': 'HEAD 分离',
      'wip.title': '未提交的更改',
      'wip.staged': '已暂存',
      'wip.unstaged': '未暂存',
      'wip.untracked': '未跟踪',
      'wip.conflicted': '冲突',
      'wip.files': '{n} 个文件',
      'wip.oneFile': '1 个文件',
      'ahead': '领先 {n}',
      'behind': '落后 {n}',
      'ref.branch': '分支',
      'ref.remote': '远程分支',
      'ref.tag': '标签',
      'parents': '父提交',
      'message': '提交信息',
      'diff.loading': '正在读取差异…',
      'diff.binary': '二进制文件 — 无文本差异',
      'diff.empty': '没有可显示的更改',
      'diff.truncated': '差异已在 500 KB 处截断',
      'diff.moreLines': '… 还有 {n} 行',
      'diff.untracked': '未跟踪文件',
      'diff.label': '差异',
      'diff.expand': '展开差异',
      'diff.restore': '还原差异大小',
      'back': '返回',
      'detail.loading': '正在读取提交…',
      'detail.files': '文件',
      'detail.noFiles': '没有文件更改',
      'detail.showingFiles': '显示 {shown} / {total} 个文件',
      'detail.filesError': '无法列出文件：{message}',
      'detail.close': '关闭',
      'detail.groupFolders': '按文件夹分组',
      'detail.flatList': '扁平列表',
      'more': '加载更多提交',
      'limit.reached': '已达提交上限',
      'truncated': '显示前 {n} 个提交',
      'refresh.failed': '无法刷新仓库',
      'fetch.failed': '无法更新远程分支',
      'fetch.done': '远程分支已更新',
      'commits.count': '{n} 个提交',
      'time.now': '刚刚',
      'time.minutes': '{n} 分钟',
      'time.hours': '{n} 小时',
      'time.days': '{n} 天',
      'error.title': '无法读取仓库',
      'error.commit': '无法加载该提交',
      'error.diff': '无法加载该差异',
      'error.retry': '重试',
      'error.network': '向 Host 的请求失败',
      'error.cancelled': '已取消',
      'error.tooLarge': '文件太大，无法显示',
      'error.notFile': '不是常规文件',
      'error.readFailed': '无法读取文件',
      'emptyResponse': 'Host 返回了空响应',
      'status.modified': '已修改',
      'status.added': '已添加',
      'status.deleted': '已删除',
      'status.renamed': '已重命名',
      'status.copied': '已复制',
      'status.typechange': '类型已更改',
      'status.unmerged': '未合并',
      'status.untracked': '未跟踪',
      'status.changed': '已更改',
      'common.unknown': '未知',
    }

    /** The guide card artwork: a small branch graph. */
    function GuideArtworkGitGraph() {
      return h('svg', { viewBox: '0 0 20 20', width: 20, height: 20, fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M6 4.5v11', stroke: '#4D93F8', strokeWidth: 1.8, strokeLinecap: 'round' }),
        h('path', { d: 'M6 10c3.4 0 5.6-1.9 7-4.4', stroke: '#E138E8', strokeWidth: 1.8, strokeLinecap: 'round' }),
        h('path', { d: 'M6 12.2c3.4 0 5.6 1.5 7 3.3', stroke: '#22C55E', strokeWidth: 1.8, strokeLinecap: 'round' }),
        h('circle', { cx: 6, cy: 4.5, r: 2, fill: '#4D93F8' }),
        h('circle', { cx: 6, cy: 15.5, r: 2, fill: '#4D93F8' }),
        h('circle', { cx: 13.6, cy: 5.2, r: 2, fill: '#E138E8' }),
        h('circle', { cx: 13.6, cy: 15.5, r: 2, fill: '#22C55E' }),
      )
    }

    function BranchIcon({ size = 14 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M5 2.5v11', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        h('path', { d: 'M5 8c2.8 0 4.5-1.6 5.6-3.6', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        h('path', { d: 'M5 9.6c2.8 0 4.5 1.3 5.6 2.7', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        h('circle', { cx: 5, cy: 2.5, r: 1.4, fill: 'currentColor' }),
        h('circle', { cx: 5, cy: 13.5, r: 1.4, fill: 'currentColor' }),
        h('circle', { cx: 11, cy: 4, r: 1.4, fill: 'currentColor' }),
        h('circle', { cx: 11, cy: 12.6, r: 1.4, fill: 'currentColor' }),
      )
    }

    function RefreshIcon({ size = 14 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M13 8a5 5 0 1 1-1.5-3.6', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
        h('path', { d: 'M13 2.6V5h-2.4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function ChevronIcon({ open }) {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', 'aria-hidden': true, style: { transform: open ? 'rotate(90deg)' : 'none', transition: 'transform .12s ease' } },
        h('path', { d: 'M6 4l4 4-4 4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    /** Double chevrons that expand a pane, or restore it when already expanded. */
    function ExpandIcon({ expanded }) {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', 'aria-hidden': true },
        h('path', {
          d: expanded ? 'M4 11l4 4 4-4M4 7l4 4 4-4' : 'M4 5l4-4 4 4M4 9l4-4 4 4',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function BackIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M10 3L5 8l5 5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function CloseIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
      )
    }

    function FolderIcon({ size = 14 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.3 1.4h3.1A1.5 1.5 0 0 1 12 5.9v5.6A1.5 1.5 0 0 1 10.5 13h-7A1.5 1.5 0 0 1 2 11.5v-7Z', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }),
      )
    }

    /** A repository: a folder carrying a branch mark. */
    function RepoIcon({ size = 14 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M2 4.6A1.6 1.6 0 0 1 3.6 3h2.3l1.2 1.3h4.3A1.6 1.6 0 0 1 13 5.9v5.5A1.6 1.6 0 0 1 11.4 13H3.6A1.6 1.6 0 0 1 2 11.4V4.6Z', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }),
        h('path', { d: 'M5.7 6.9v3.2', stroke: 'currentColor', strokeWidth: 1.1, strokeLinecap: 'round' }),
        h('path', { d: 'M5.7 8.9c1.3 0 2-.7 2.5-1.9', stroke: 'currentColor', strokeWidth: 1.1, strokeLinecap: 'round' }),
        h('circle', { cx: 5.7, cy: 6.6, r: 0.95, fill: 'currentColor' }),
        h('circle', { cx: 8.5, cy: 6.6, r: 0.95, fill: 'currentColor' }),
      )
    }

    function ListIcon({ size = 14 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M3 4h10M3 8h10M3 12h10', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
      )
    }

    /** Shorten a hash for display. */
    function shortHash(hash) {
      return typeof hash === 'string' ? hash.slice(0, 7) : ''
    }

    /** The active document language, or undefined to follow the browser. */
    function documentLocale() {
      if (typeof document === 'undefined' || document.documentElement === null) return undefined
      const lang = document.documentElement.lang
      return typeof lang === 'string' && lang !== '' ? lang : undefined
    }

    /** Format an absolute date for a tooltip. */
    function formatDate(seconds) {
      const date = new Date(Number(seconds) * 1000)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleString(documentLocale())
    }

    /** Relative time using the plugin's own vocabulary. */
    function relativeTime(seconds, t) {
      const value = Number(seconds)
      if (!Number.isFinite(value) || value <= 0) return ''
      const diff = Math.max(0, Math.floor(Date.now() / 1000) - value)
      if (diff < 60) return t('time.now')
      if (diff < 3600) return t('time.minutes', { n: Math.floor(diff / 60) })
      if (diff < 86400) return t('time.hours', { n: Math.floor(diff / 3600) })
      if (diff < 86400 * 30) return t('time.days', { n: Math.floor(diff / 86400) })
      return new Date(value * 1000).toLocaleDateString(documentLocale())
    }

    /** Build one API URL for this plugin's Host route. */
    function apiUrl(endpoint, params) {
      const url = new URL(`${ROUTE}/${endpoint}`, window.location.origin)
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null || value === '') continue
        url.searchParams.set(key, String(value))
      }
      return url.toString()
    }

    /** Fetch JSON and fold transport failures into the `{ ok: false }` shape. */
    async function fetchJson(endpoint, params, signal) {
      let response
      try {
        response = await fetch(apiUrl(endpoint, params), {
          signal,
          cache: 'no-store',
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        })
      } catch (error) {
        if (error !== null && error !== undefined && error.name === 'AbortError') throw error
        return { ok: false, code: 'network', message: error instanceof Error ? error.message : String(error) }
      }
      try {
        return await response.json()
      } catch {
        return { ok: false, code: 'bad-response', message: `HTTP ${response.status}` }
      }
    }

    /**
     * Whether the Host answered a request as an unknown route, which is what an
     * older Host half without the endpoint does.
     * @param {object | null | undefined} result - endpoint payload.
     * @returns {boolean}
     */
    function routeMissing(result) {
      if (result === null || result === undefined) return false
      if (result.code === 'not-found') return true
      return result.code === 'bad-response' && /HTTP 40[45]/.test(String(result.message))
    }

    /**
     * Classify each visible commit by the refs that can reach it: `local` when
     * a local branch or HEAD reaches it, `remote` when only remote branches do,
     * and `none` for tag-only or otherwise unreferenced history.
     */
    function computeScopes(commits, refs, headHash) {
      const byHash = new Map(commits.map(commit => [commit.hash, commit]))
      const reach = tips => {
        const seen = new Set()
        const stack = tips.filter(hash => byHash.has(hash))
        while (stack.length > 0) {
          const hash = stack.pop()
          if (seen.has(hash)) continue
          seen.add(hash)
          const commit = byHash.get(hash)
          for (const parent of commit.parents) {
            if (byHash.has(parent) && !seen.has(parent)) stack.push(parent)
          }
        }
        return seen
      }
      const localTips = refs.heads.map(ref => ref.hash)
      if (typeof headHash === 'string' && headHash !== '') localTips.push(headHash)
      const local = reach(localTips)
      const remote = reach(refs.remotes.map(ref => ref.hash))
      const scopes = new Map()
      for (const commit of commits) {
        scopes.set(commit.hash, local.has(commit.hash) ? 'local' : remote.has(commit.hash) ? 'remote' : 'none')
      }
      return scopes
    }

    /**
     * Assign commits to lanes and derive the SVG segments of one row.
     * Lanes are append-only while they stay active, so every line stays on its
     * column until the commit it waits for arrives; a merge moves into a free
     * column at the child row.
     */
    function computeLayout(commits) {
      const rows = []
      let lanes = []
      let vertical = []
      const primary = new Map()
      const allocate = list => {
        for (let index = 0; index < list.length; index += 1) {
          if (list[index] === null || list[index] === undefined) return index
        }
        list.push(null)
        return list.length - 1
      }
      const laneExpecting = (hash, list) => {
        const preferred = primary.get(hash)
        if (preferred !== undefined && list[preferred] === hash) return preferred
        return list.indexOf(hash)
      }
      for (const commit of commits) {
        const before = lanes.slice()
        const beforeVertical = vertical.slice()
        let lane = before.indexOf(commit.hash)
        const preferredLane = primary.get(commit.hash)
        if (preferredLane !== undefined && before[preferredLane] === commit.hash) lane = preferredLane
        if (lane === -1) {
          lane = allocate(lanes)
          lanes[lane] = commit.hash
          before[lane] = null
          beforeVertical[lane] = false
          vertical[lane] = false
        }
        primary.set(commit.hash, lane)
        const after = lanes.slice()
        const afterVertical = vertical.slice()
        for (let index = 0; index < after.length; index += 1) {
          if (index !== lane && after[index] === commit.hash) {
            after[index] = null
            afterVertical[index] = false
          }
        }
        const parents = Array.isArray(commit.parents) ? commit.parents : []
        const edges = []
        after[lane] = null
        afterVertical[lane] = false
        const first = parents[0]
        if (first !== undefined) {
          const existing = laneExpecting(first, after)
          if (existing !== -1) {
            // Keep this branch's own lane alive down to the shared parent.
            // The parent row will merge it into the existing (primary) lane
            // with a short corner, so the branch line stays vertical and never
            // repaints the target lane.
            after[lane] = first
            afterVertical[lane] = true
            if (!primary.has(first)) primary.set(first, existing)
          } else {
            after[lane] = first
            afterVertical[lane] = true
            if (!primary.has(first)) primary.set(first, lane)
          }
        }
        for (let index = 1; index < parents.length; index += 1) {
          const parent = parents[index]
          const existing = laneExpecting(parent, after)
          if (existing !== -1) {
            // A merge edge belongs to the branch it joins, so its corner and
            // its short run down the target lane use the target lane colour,
            // not the merge commit's own (usually main) colour.
            edges.push({ to: existing, parent, color: LANE_COLORS[existing % LANE_COLORS.length] })
            if (!primary.has(parent)) primary.set(parent, existing)
            continue
          }
          const target = allocate(after)
          after[target] = parent
          afterVertical[target] = true
          edges.push({ to: target, parent, color: LANE_COLORS[target % LANE_COLORS.length] })
          if (!primary.has(parent)) primary.set(parent, target)
        }
        rows.push({ commit, lane, before, after, beforeVertical, afterVertical, edges })
        lanes = after
        vertical = afterVertical
      }
      let maxLanes = 1
      for (const row of rows) maxLanes = Math.max(maxLanes, row.before.length, row.after.length)
      const positions = new Map()
      rows.forEach((row, index) => {
        positions.set(row.commit.hash, { row: index, lane: row.lane })
      })
      return { rows, maxLanes, positions }
    }

    /** One row's graph drawing. */
    function GraphCell({ row, rowIndex, laneWidth, width, positions, scope, scopes }) {
      const xOf = lane => GRAPH_PAD + lane * laneWidth
      const mid = ROW_H / 2
      const segmentList = []
      const scopeOf = hash => (hash === null || hash === undefined ? 'local' : (scopes.get(hash) || 'local'))
      const opacityOf = value => (value === 'remote' ? 0.5 : 1)
      const commitOpacity = opacityOf(scope)
      const length = Math.max(row.before.length, row.after.length)
      for (let lane = 0; lane < length; lane += 1) {
        const beforeVertical = row.beforeVertical[lane] === true
        const afterVertical = row.afterVertical[lane] === true
        if (lane === row.lane) continue
        const color = LANE_COLORS[lane % LANE_COLORS.length]
        const laneHash = row.after[lane] !== null && row.after[lane] !== undefined ? row.after[lane] : row.before[lane]
        const laneOpacity = opacityOf(scopeOf(laneHash))
        if (beforeVertical && afterVertical) {
          segmentList.push({ d: `M ${xOf(lane)} 0 L ${xOf(lane)} ${ROW_H}`, color, width: 1.6, opacity: laneOpacity })
        } else if (beforeVertical) {
          segmentList.push({
            d: `M ${xOf(lane)} 0 C ${xOf(lane)} ${mid * 0.55}, ${xOf(row.lane)} ${mid * 0.55}, ${xOf(row.lane)} ${mid}`,
            color,
            width: 1.6,
            opacity: laneOpacity,
          })
        }
      }
      if (row.beforeVertical[row.lane] === true) {
        segmentList.push({
          d: `M ${xOf(row.lane)} 0 L ${xOf(row.lane)} ${mid - 5}`,
          color: LANE_COLORS[row.lane % LANE_COLORS.length],
          width: 1.6,
          opacity: commitOpacity,
        })
      }
      if (row.afterVertical[row.lane] === true) {
        segmentList.push({
          d: `M ${xOf(row.lane)} ${mid + 5} L ${xOf(row.lane)} ${ROW_H}`,
          color: LANE_COLORS[row.lane % LANE_COLORS.length],
          width: 1.6,
          opacity: commitOpacity,
        })
      }
      for (const edge of row.edges) {
        const targetX = xOf(edge.to)
        const targetBefore = row.beforeVertical[edge.to] === true
        const targetAfter = row.afterVertical[edge.to] === true
        const edgeRemote = scope === 'remote' || scopeOf(edge.parent) === 'remote'
        const opacity = edgeRemote ? 0.5 : 1
        const dip = Math.min(10, mid - 4)
        // Join the branch lane at this row, then let that lane run down to the
        // parent. The corner belongs to the branch, not to the target line.
        segmentList.push({
          d: `M ${xOf(row.lane)} ${mid} C ${xOf(row.lane)} ${mid + dip}, ${targetX} ${mid + dip}, ${targetX} ${mid + dip}`,
          color: edge.color,
          width: 2,
          opacity,
        })
        if (!targetBefore && targetAfter) {
          segmentList.push({
            d: `M ${targetX} ${mid + dip} L ${targetX} ${ROW_H}`,
            color: edge.color,
            width: 1.8,
            opacity,
          })
        }
      }
      const color = LANE_COLORS[row.lane % LANE_COLORS.length]
      return h('svg', {
        width,
        height: ROW_H,
        viewBox: `0 0 ${width} ${ROW_H}`,
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block', overflow: 'visible' },
      },
      segmentList.map((segment, index) => h('path', {
        key: `s${index}`,
        d: segment.d,
        fill: 'none',
        stroke: segment.color,
        strokeWidth: segment.width,
        strokeLinecap: 'round',
        opacity: segment.opacity === undefined ? 1 : segment.opacity,
      })),
      row.commit.isHead === true
        ? h('path', {
          // A hill over the active commit, not a cup-like ring around it.
          d: `M ${xOf(row.lane) - 8} ${mid - 3} Q ${xOf(row.lane)} ${mid - 15} ${xOf(row.lane) + 8} ${mid - 3}`,
          fill: color,
          fillOpacity: 0.2,
          stroke: color,
          strokeWidth: 1.8,
          strokeLinecap: 'round',
        })
        : null,
      h('circle', {
        cx: xOf(row.lane),
        cy: mid,
        r: 4.5,
        fill: color,
        stroke: 'none',
        strokeWidth: 0,
        opacity: commitOpacity,
      }))
    }

    /** Reference labels on a commit row. */
    function RefChips({ refs, color, t }) {
      if (!Array.isArray(refs) || refs.length === 0) return null
      const shown = refs.slice(0, 3)
      const rest = refs.slice(3)
      return h(Fragment, null,
        shown.map((ref, index) => h('span', {
          key: `${ref.type}:${ref.name}:${index}`,
          className: `gg-ref${ref.current === true ? ' is-current' : ''}${ref.type === 'tag' ? ' is-tag' : ''}${ref.type === 'remote' ? ' is-remote' : ''}`,
          style: { '--ref-color': color },
          title: `${ref.type === 'tag' ? t('ref.tag') : ref.type === 'remote' ? t('ref.remote') : t('ref.branch')} ${ref.name}`,
        },
        h('span', { className: 'gg-ref-dot' }),
        h('span', { className: 'gg-ref-name' }, ref.name))),
        rest.length > 0
          ? h('span', { className: 'gg-ref', title: rest.map(ref => ref.name).join('\n') }, `+${rest.length}`)
          : null,
      )
    }

    /** One commit row. */
    function CommitRow({ row, index, laneWidth, graphWidth, selected, scope, scopes, positions, onOpen, onFocus, tabIndex, t }) {
      const commit = row.commit
      const color = LANE_COLORS[row.lane % LANE_COLORS.length]
      const refsLabel = Array.isArray(commit.refs) && commit.refs.length > 0
        ? ` [${commit.refs.map(ref => ref.name).join(', ')}]`
        : ''
      const author = commit.author || t('common.unknown')
      const label = `${commit.subject || shortHash(commit.hash)}, ${author}, ${relativeTime(commit.date, t)}, ${shortHash(commit.hash)}${refsLabel}`
      return h('button', {
        type: 'button',
        className: 'gg-row',
        'data-index': index,
        'data-hash': commit.hash,
        'data-scope': scope,
        'data-head': commit.isHead === true ? 'true' : 'false',
        'data-selected': selected ? 'true' : 'false',
        tabIndex,
        'aria-label': label,
        'aria-current': commit.isHead === true ? 'true' : undefined,
        onClick: () => onOpen(commit),
        onFocus: () => onFocus(index),
        title: commit.subject || shortHash(commit.hash),
      },
      h('span', { className: 'gg-graph-cell' },
        h(GraphCell, { row, rowIndex: index, laneWidth, width: graphWidth, positions, scope, scopes })),
      h('span', { className: 'gg-main' },
        h('span', { className: 'gg-line' },
          h(RefChips, { refs: commit.refs, color, t }),
          h('span', { className: 'gg-subject' }, commit.subject || shortHash(commit.hash))),
        h('span', { className: 'gg-meta', title: formatDate(commit.date) },
          `${author} · ${relativeTime(commit.date, t)} · ${shortHash(commit.hash)}`)))
    }

    /** The dashed uncommitted-changes card above the graph. */
    function WipCard({ data, open, onToggle, onDiff, groupFolders, onToggleGroup, t }) {
      const [collapsed, setCollapsed] = useState(() => new Set())
      const [collapsedSections, setCollapsedSections] = useState(() => new Set())
      const counts = data.status.counts
      const sections = [
        { key: 'conflicted', label: t('wip.conflicted'), files: data.status.entries.filter(entry => entry.kind === 'conflicted') },
        { key: 'staged', label: t('wip.staged'), files: data.status.entries.filter(entry => entry.kind === 'tracked' && entry.x !== '.' && entry.x !== '?') },
        { key: 'unstaged', label: t('wip.unstaged'), files: data.status.entries.filter(entry => entry.kind === 'tracked' && entry.y !== '.') },
        { key: 'untracked', label: t('wip.untracked'), files: data.status.entries.filter(entry => entry.kind === 'untracked') },
      ]
      const visibleSections = sections.filter(section => section.files.length > 0)
      const summary = counts.total === 1 ? t('wip.oneFile') : t('wip.files', { n: counts.total })

      const toggleFolder = key => setCollapsed(previous => {
        const next = new Set(previous)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })

      const toggleSection = key => setCollapsedSections(previous => {
        const next = new Set(previous)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })

      const fileRow = (section, entry, depth, showFullPath) => {
        const letter = section.key === 'untracked' ? '?' : section.key === 'conflicted' ? 'U' : section.key === 'staged' ? entry.x : entry.y
        const kind = section.key === 'untracked' ? 'untracked' : section.key === 'conflicted' ? 'unmerged' : (section.key === 'staged' ? entry.indexKind : entry.worktreeKind)
        const stats = section.key === 'staged' ? entry.stats && entry.stats.staged : entry.stats && entry.stats.worktree
        return h('button', {
          key: `${section.key}:${entry.path}`,
          type: 'button',
          className: 'gg-file',
          style: depth === 0 ? undefined : { paddingLeft: 6 + depth * 14 },
          title: entry.origPath !== null && entry.origPath !== undefined ? `${entry.origPath} → ${entry.path}` : entry.path,
          onClick: () => onDiff(entry, section.key),
        },
        h('span', { className: `gg-badge is-${kind}`, 'aria-label': t(`status.${kind}`) }, letter),
        h('span', { className: 'gg-file-path' }, showFullPath ? entry.path : entry.name || entry.path),
        stats !== null && stats !== undefined
          ? h('span', { className: 'gg-file-stats' },
            stats.additions !== null && stats.additions > 0 ? h('span', { className: 'gg-add' }, `+${stats.additions}`) : null,
            stats.deletions !== null && stats.deletions > 0 ? h('span', { className: 'gg-del' }, `−${stats.deletions}`) : null)
          : null)
      }

      const renderTree = (section, node, depth) => {
        const folders = [...node.folders.values()].sort((left, right) => left.name.localeCompare(right.name))
        const sortedFiles = node.files.slice().sort((left, right) => left.name.localeCompare(right.name))
        return h(Fragment, null,
          folders.map(folder => {
            const { node: target, label } = compactFolder(folder)
            const folderKey = `${section.key}:${target.path}`
            const isCollapsed = collapsed.has(folderKey)
            return h(Fragment, { key: `d:${folderKey}` },
              h('button', {
                type: 'button',
                className: 'gg-detail-folder',
                style: { paddingLeft: 6 + depth * 14 },
                onClick: () => toggleFolder(folderKey),
                'aria-expanded': !isCollapsed,
              },
              h(ChevronIcon, { open: !isCollapsed }),
              h(FolderIcon, { size: 13 }),
              h('span', { className: 'gg-detail-folder-name' }, label),
              h('span', { className: 'gg-detail-folder-count' }, String(countTreeFiles(target)))),
              isCollapsed ? null : renderTree(section, target, depth + 1))
          }),
          sortedFiles.map(entry => fileRow(section, entry, depth, false)))
      }

      return h('section', { className: 'gg-wip' },
        h('div', { className: 'gg-wip-head' },
          h('button', {
            type: 'button',
            className: 'gg-wip-toggle',
            onClick: onToggle,
            'aria-expanded': open,
          },
          h('span', { className: 'gg-wip-dot' }),
          h('span', { className: 'gg-wip-titles' },
            h('span', { className: 'gg-wip-title' }, t('wip.title')),
            h('span', { className: 'gg-wip-sub' }, summary)),
          h(ChevronIcon, { open })),
          open
            ? h('button', {
              type: 'button',
              className: 'gg-icon-button',
              onClick: onToggleGroup,
              title: groupFolders ? t('detail.flatList') : t('detail.groupFolders'),
              'aria-label': groupFolders ? t('detail.flatList') : t('detail.groupFolders'),
              'aria-pressed': groupFolders,
            }, groupFolders ? h(ListIcon) : h(FolderIcon))
            : null),
        open
          ? h('div', { className: 'gg-wip-body' },
            visibleSections.map(section => {
              const isSectionCollapsed = collapsedSections.has(section.key)
              return h('div', { className: 'gg-section', key: section.key },
                h('button', {
                  type: 'button',
                  className: 'gg-section-title',
                  onClick: () => toggleSection(section.key),
                  'aria-expanded': !isSectionCollapsed,
                },
                h(ChevronIcon, { open: !isSectionCollapsed }),
                h('span', { className: 'gg-section-label' }, section.label),
                h('span', { className: 'gg-section-count' }, String(section.files.length))),
                isSectionCollapsed
                  ? null
                  : groupFolders
                    ? renderTree(section, buildFileTree(section.files), 0)
                    : section.files.map(entry => fileRow(section, entry, 0, true)))
            }))
          : null,
      )
    }

    /** A centered loading state. */
    function LoadingView({ label }) {
      return h('div', { className: 'gg-center', role: 'status' },
        h('span', { className: 'gg-spinner' }),
        h('span', null, label))
    }

    /** A centered failure state with retry. */
    function ErrorView({ error, t, onRetry, title }) {
      const code = error && error.code
      const resolvedTitle = title !== undefined
        ? title
        : code === 'not-a-repo' ? t('notRepo') : code === 'git-not-found' ? t('gitMissing') : t('error.title')
      const hint = code === 'not-a-repo' ? t('notRepoHint') : code === 'git-not-found' ? t('gitMissingHint') : null
      // A localized hint replaces the Host's English diagnostic; anything else
      // stays visible as technical detail (for example, git's own stderr).
      const knownDetail = code === 'too-large' ? t('error.tooLarge')
        : code === 'not-a-file' ? t('error.notFile')
          : code === 'read-failed' ? t('error.readFailed')
            : null
      const detail = hint !== null
        ? null
        : knownDetail !== null ? knownDetail
          : code === 'network' ? t('error.network')
            : code === 'cancelled' ? t('error.cancelled')
              : error && error.message ? error.message : null
      return h('div', { className: 'gg-center', role: 'alert' },
        h('span', { className: 'gg-error-title' }, resolvedTitle),
        hint !== null ? h('span', { className: 'gg-error-message' }, hint) : null,
        detail !== null ? h('span', { className: 'gg-error-message' }, detail) : null,
        onRetry !== undefined
          ? h('button', { type: 'button', className: 'gg-button', onClick: onRetry }, t('error.retry'))
          : null)
    }

    /** A centered empty state. */
    function EmptyView({ label }) {
      return h('div', { className: 'gg-center' }, h('span', { className: 'gg-empty' }, label))
    }

    /** A unified diff, coloured by line kind. */
    function DiffView({ payload, t }) {
      if (payload.binary === true) {
        return h('div', { className: 'gg-center' }, h('span', { className: 'gg-empty' }, t('diff.binary')))
      }
      if (!payload.diff) {
        return h('div', { className: 'gg-center' }, h('span', { className: 'gg-empty' }, t('diff.empty')))
      }
      const lines = payload.diff.split(/\r?\n/)
      const shown = lines.slice(0, 2500)
      return h('div', { className: 'gg-diff-wrap', tabIndex: 0, role: 'region', 'aria-label': t('diff.label') },
        h('pre', { className: 'gg-diff' },
          shown.map((line, index) => {
            let className = 'gg-diff-line'
            if (line.startsWith('+++') || line.startsWith('---')) className += ' is-file'
            else if (line.startsWith('@@')) className += ' is-hunk'
            else if (line.startsWith('+')) className += ' is-add'
            else if (line.startsWith('-')) className += ' is-del'
            return h('span', { key: index, className }, `${line}\n`)
          })),
        payload.truncated === true ? h('div', { className: 'gg-diff-note' }, t('diff.truncated')) : null,
        lines.length > shown.length
          ? h('div', { className: 'gg-diff-note' }, t('diff.moreLines', { n: lines.length - shown.length }))
          : null)
    }

    /** Map a name-status letter to the badge kind used by the working-tree card. */
    function commitFileKind(status) {
      switch (status) {
        case 'A': return 'added'
        case 'D': return 'deleted'
        case 'R': return 'renamed'
        case 'C': return 'copied'
        case 'T': return 'typechange'
        case 'U': return 'unmerged'
        default: return 'modified'
      }
    }

    /** Count files below one folder node. */
    function countTreeFiles(node) {
      let count = node.files.length
      for (const child of node.folders.values()) count += countTreeFiles(child)
      return count
    }

    /** Build a folder tree from the flat changed-file list. */
    function buildFileTree(files) {
      const root = { name: '', path: '', folders: new Map(), files: [] }
      for (const file of files) {
        const parts = String(file.path).split('/').filter(part => part !== '')
        if (parts.length === 0) continue
        let node = root
        let path = ''
        for (let index = 0; index < parts.length - 1; index += 1) {
          path = path === '' ? parts[index] : `${path}/${parts[index]}`
          let child = node.folders.get(parts[index])
          if (child === undefined) {
            child = { name: parts[index], path, folders: new Map(), files: [] }
            node.folders.set(parts[index], child)
          }
          node = child
        }
        node.files.push({ ...file, name: parts[parts.length - 1] })
      }
      return root
    }

    /** Collapse a chain of single-child, file-less folders into one row label. */
    function compactFolder(node) {
      let cursor = node
      let label = node.name
      while (cursor.files.length === 0 && cursor.folders.size === 1) {
        const only = [...cursor.folders.values()][0]
        label = `${label}/${only.name}`
        cursor = only
      }
      return { node: cursor, label }
    }

    /**
     * Drag the top edge of a bottom pane; moving the pointer up grows it.
     * @param {PointerEvent} event - pointerdown on the grip.
     * @param {number} height - current pane height.
     * @param {(height: number) => void} onResize - receives the next height.
     */
    function beginPaneResize(event, height, onResize) {
      if (event.button !== 0) return
      event.preventDefault()
      const startY = event.clientY
      const startHeight = height
      const move = moveEvent => onResize(Math.max(180, Math.min(680, startHeight + startY - moveEvent.clientY)))
      const stop = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', stop)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', stop, { once: true })
    }

    /**
     * Bottom pane for one commit: metadata, message, and the changed files
     * grouped by folder (or as a flat list). The graph above stays visible.
     */
    function CommitDetailPane({ cwd, hash, height, onResize, onClose, onFileDiff, groupFolders, onToggleGroup, t }) {
      const [commit, setCommit] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState(null)
      const [tick, setTick] = useState(0)
      const [collapsed, setCollapsed] = useState(() => new Set())

      useEffect(() => {
        const controller = new AbortController()
        let alive = true
        setLoading(true)
        setCommit(null)
        setError(null)
        fetchJson('commit', { cwd, hash }, controller.signal).then(payload => {
          if (!alive) return
          if (payload !== null && payload !== undefined && payload.ok === true) setCommit(payload.commit)
          else setError(payload || { ok: false, message: t('emptyResponse') })
        }).catch(failure => {
          if (!alive || (failure !== null && failure !== undefined && failure.name === 'AbortError')) return
          setError({ ok: false, code: 'network', message: failure instanceof Error ? failure.message : String(failure) })
        }).finally(() => {
          if (alive) setLoading(false)
        })
        return () => {
          alive = false
          controller.abort()
        }
      }, [cwd, hash, tick])

      const startResize = event => beginPaneResize(event, height, onResize)

      const files = commit !== null && Array.isArray(commit.files) ? commit.files : []
      const body = commit !== null && commit.body && commit.body !== commit.subject ? commit.body : ''
      const toggleFolder = path => setCollapsed(previous => {
        const next = new Set(previous)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        return next
      })
      const fileRow = (file, depth, fullPath) => h('button', {
        key: `f:${file.path}`,
        type: 'button',
        className: 'gg-detail-file',
        style: { paddingLeft: 8 + depth * 14 },
        title: file.origPath ? `${file.origPath} → ${file.path}` : file.path,
        onClick: () => onFileDiff(file),
      },
      h('span', { className: `gg-badge is-${commitFileKind(file.status)}` }, file.status || 'M'),
      h('span', { className: 'gg-detail-file-path' }, fullPath ? file.path : file.name || file.path),
      file.additions !== null && file.additions > 0 ? h('span', { className: 'gg-add' }, `+${file.additions}`) : null,
      file.deletions !== null && file.deletions > 0 ? h('span', { className: 'gg-del' }, `−${file.deletions}`) : null)
      const renderTree = (node, depth) => {
        const folders = [...node.folders.values()].sort((left, right) => left.name.localeCompare(right.name))
        const sortedFiles = node.files.slice().sort((left, right) => left.name.localeCompare(right.name))
        return h(Fragment, null,
          folders.map(folder => {
            const { node: target, label } = compactFolder(folder)
            const isCollapsed = collapsed.has(target.path)
            return h(Fragment, { key: `d:${target.path}` },
              h('button', {
                type: 'button',
                className: 'gg-detail-folder',
                style: { paddingLeft: 8 + depth * 14 },
                onClick: () => toggleFolder(target.path),
                'aria-expanded': !isCollapsed,
              },
              h(ChevronIcon, { open: !isCollapsed }),
              h(FolderIcon, { size: 13 }),
              h('span', { className: 'gg-detail-folder-name' }, label),
              h('span', { className: 'gg-detail-folder-count' }, String(countTreeFiles(target)))),
              isCollapsed ? null : renderTree(target, depth + 1))
          }),
          sortedFiles.map(file => fileRow(file, depth, false)))
      }
      return h('section', { className: 'gg-detail', style: { height } },
        h('div', {
          className: 'gg-detail-grip',
          onPointerDown: startResize,
          role: 'separator',
          'aria-orientation': 'horizontal',
          'aria-label': t('detail.files'),
        }),
        h('div', { className: 'gg-detail-head' },
          h('span', { className: 'gg-hash' }, shortHash(hash)),
          h('span', { className: 'gg-detail-subject', title: commit !== null ? commit.subject : '' },
            commit !== null ? commit.subject : t('detail.loading')),
          h('button', {
            type: 'button',
            className: 'gg-icon-button',
            onClick: () => setTick(value => value + 1),
            title: t('refresh'),
            'aria-label': t('refresh'),
            disabled: loading,
          }, loading ? h('span', { className: 'gg-spinner gg-spinner-small' }) : h(RefreshIcon)),
          h('button', {
            type: 'button',
            className: 'gg-icon-button',
            onClick: onClose,
            title: t('detail.close'),
            'aria-label': t('detail.close'),
          }, h(CloseIcon))),
        loading
          ? h(LoadingView, { label: t('detail.loading') })
          : error !== null
            ? h(ErrorView, { error, t, title: t('error.commit'), onRetry: () => setTick(value => value + 1) })
            : h(Fragment, null,
              h('div', { className: 'gg-detail-meta' },
                h('span', null, `${commit.author} <${commit.email}>`),
                h('span', null, ` · ${formatDate(commit.authorDate)}`),
                h('span', null, ` · ${t('parents')}: ${commit.parents.length}`)),
              body !== ''
                ? h('details', { className: 'gg-detail-message' },
                  h('summary', null, t('message')),
                  h('pre', { className: 'gg-message' }, body))
                : null,
              h('div', { className: 'gg-detail-files' },
                h('div', { className: 'gg-detail-files-head' },
                  h('span', null, t('detail.files')),
                  h('span', {
                    className: 'gg-count',
                    title: commit.filesTruncated
                      ? t('detail.showingFiles', { shown: files.length, total: commit.filesTotal })
                      : undefined,
                  }, commit.filesTruncated ? `${files.length} / ${commit.filesTotal}` : String(files.length)),
                  h('button', {
                    type: 'button',
                    className: 'gg-icon-button',
                    onClick: onToggleGroup,
                    title: groupFolders ? t('detail.flatList') : t('detail.groupFolders'),
                    'aria-label': groupFolders ? t('detail.flatList') : t('detail.groupFolders'),
                    'aria-pressed': groupFolders,
                  }, groupFolders ? h(ListIcon) : h(FolderIcon))),
                files.length === 0
                  ? h('div', { className: 'gg-detail-empty' }, t('detail.noFiles'))
                  : groupFolders
                    ? renderTree(buildFileTree(files), 0)
                    : files.map(file => fileRow(file, 0, true)),
                commit.filesTruncated
                  ? h('div', { className: 'gg-detail-note' }, t('detail.showingFiles', { shown: files.length, total: commit.filesTotal }))
                  : null,
                commit.filesError ? h('div', { className: 'gg-detail-note' }, t('detail.filesError', { message: commit.filesError })) : null)))
    }

    /**
     * Bottom pane for one file of a commit: its patch against the first parent.
     * The commit details stay one click away through the back button.
     */
    function CommitDiffPane({ cwd, hash, file, height, onResize, onBack, onClose, t }) {
      const [payload, setPayload] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState(null)
      const [tick, setTick] = useState(0)

      useEffect(() => {
        const controller = new AbortController()
        let alive = true
        setLoading(true)
        setPayload(null)
        setError(null)
        fetchJson('commit-diff', { cwd, hash, path: file.path }, controller.signal).then(result => {
          if (!alive) return
          if (result !== null && result !== undefined && result.ok === true) setPayload(result)
          else setError(result || { ok: false, message: t('emptyResponse') })
        }).catch(failure => {
          if (!alive || (failure !== null && failure !== undefined && failure.name === 'AbortError')) return
          setError({ ok: false, code: 'network', message: failure instanceof Error ? failure.message : String(failure) })
        }).finally(() => {
          if (alive) setLoading(false)
        })
        return () => {
          alive = false
          controller.abort()
        }
      }, [cwd, hash, file.path, tick])

      const pathTitle = file.origPath ? `${file.origPath} → ${file.path}` : file.path

      return h('section', { className: 'gg-detail', style: { height } },
        h('div', {
          className: 'gg-detail-grip',
          onPointerDown: event => beginPaneResize(event, height, onResize),
          role: 'separator',
          'aria-orientation': 'horizontal',
          'aria-label': t('diff.label'),
        }),
        h('div', { className: 'gg-detail-head' },
          h('button', {
            type: 'button',
            className: 'gg-icon-button',
            onClick: onBack,
            title: t('back'),
            'aria-label': t('back'),
          }, h(BackIcon)),
          h('span', { className: 'gg-hash' }, shortHash(hash)),
          h('span', { className: 'gg-detail-subject', title: pathTitle }, file.path),
          h('button', {
            type: 'button',
            className: 'gg-icon-button',
            onClick: () => setTick(value => value + 1),
            title: t('refresh'),
            'aria-label': t('refresh'),
            disabled: loading,
          }, loading ? h('span', { className: 'gg-spinner gg-spinner-small' }) : h(RefreshIcon)),
          h('button', {
            type: 'button',
            className: 'gg-icon-button',
            onClick: onClose,
            title: t('detail.close'),
            'aria-label': t('detail.close'),
          }, h(CloseIcon))),
        loading
          ? h(LoadingView, { label: t('diff.loading') })
          : error !== null
            ? h(ErrorView, { error, t, title: t('error.diff'), onRetry: () => setTick(value => value + 1) })
            : payload === null
              ? h(EmptyView, { label: t('diff.empty') })
              : h('div', { className: 'gg-detail-diff' }, h(DiffView, { payload, t })))
    }

    /**
     * Bottom pane for one working-tree file: its staged, unstaged, conflicted,
     * or untracked diff. The graph above stays visible.
     */
    function WipDiffPane({ cwd, file, section, height, expanded, onToggleExpand, onResize, onClose, t }) {
      const [payload, setPayload] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState(null)
      const [tick, setTick] = useState(0)

      useEffect(() => {
        const controller = new AbortController()
        let alive = true
        setLoading(true)
        setPayload(null)
        setError(null)
        fetchJson('diff', {
          cwd,
          path: file.path,
          staged: section === 'staged' ? '1' : '0',
          untracked: section === 'untracked' ? '1' : '0',
        }, controller.signal).then(result => {
          if (!alive) return
          if (result !== null && result !== undefined && result.ok === true) setPayload(result)
          else setError(result || { ok: false, message: t('emptyResponse') })
        }).catch(failure => {
          if (!alive || (failure !== null && failure !== undefined && failure.name === 'AbortError')) return
          setError({ ok: false, code: 'network', message: failure instanceof Error ? failure.message : String(failure) })
        }).finally(() => {
          if (alive) setLoading(false)
        })
        return () => {
          alive = false
          controller.abort()
        }
      }, [cwd, file.path, section, tick])

      const sectionLabel = section === 'untracked' ? t('diff.untracked')
        : section === 'staged' ? t('wip.staged')
          : section === 'conflicted' ? t('wip.conflicted') : t('wip.unstaged')
      const pathTitle = file.origPath ? `${file.origPath} → ${file.path}` : file.path

      return h('section', { className: 'gg-detail', style: { height } },
        h('div', {
          className: 'gg-detail-grip',
          onPointerDown: event => beginPaneResize(event, height, onResize),
          role: 'separator',
          'aria-orientation': 'horizontal',
          'aria-label': t('diff.label'),
        }),
        h('div', { className: 'gg-detail-head' },
          h('span', { className: 'gg-branch', title: sectionLabel }, sectionLabel),
          h('span', { className: 'gg-detail-subject', title: pathTitle }, file.path),
          h('button', {
            type: 'button',
            className: 'gg-icon-button',
            onClick: onToggleExpand,
            title: expanded ? t('diff.restore') : t('diff.expand'),
            'aria-label': expanded ? t('diff.restore') : t('diff.expand'),
            'aria-pressed': expanded,
          }, h(ExpandIcon, { expanded })),
          h('button', {
            type: 'button',
            className: 'gg-icon-button',
            onClick: () => setTick(value => value + 1),
            title: t('refresh'),
            'aria-label': t('refresh'),
            disabled: loading,
          }, loading ? h('span', { className: 'gg-spinner gg-spinner-small' }) : h(RefreshIcon)),
          h('button', {
            type: 'button',
            className: 'gg-icon-button',
            onClick: onClose,
            title: t('detail.close'),
            'aria-label': t('detail.close'),
          }, h(CloseIcon))),
        loading
          ? h(LoadingView, { label: t('diff.loading') })
          : error !== null
            ? h(ErrorView, { error, t, title: t('error.diff'), onRetry: () => setTick(value => value + 1) })
            : payload === null
              ? h(EmptyView, { label: t('diff.empty') })
              : h('div', { className: 'gg-detail-diff' }, h(DiffView, { payload, t })))
    }

    /**
     * The tab body: toolbar, uncommitted-changes card, and commit graph.
     * @param props - composed slot props.
     */
    function GitGraphTab(props) {
      const { useTabInfo, useSessions, sessionId, t } = props
      const info = useTabInfo()
      const tab = info.tab
      const cwd = useSessions(sessions => (sessions.byId[sessionId] === undefined ? undefined : sessions.byId[sessionId].cwd))

      const [limit, setLimit] = useState(INITIAL_LIMIT)
      const [branch, setBranch] = useState('')
      const [data, setData] = useState(null)
      const [error, setError] = useState(null)
      const [fetchError, setFetchError] = useState(null)
      const [fetchNotice, setFetchNotice] = useState(false)
      const [loading, setLoading] = useState(true)
      const [fetching, setFetching] = useState(false)
      const [fetchingRemote, setFetchingRemote] = useState(false)
      const [spin, setSpin] = useState(false)
      const [tick, setTick] = useState(0)
      const [wipOpen, setWipOpen] = useState(true)
      const [wipGroupFolders, setWipGroupFolders] = useState(true)
      const [wipDiff, setWipDiff] = useState(null)
      const [selectedCommit, setSelectedCommit] = useState(null)
      const [commitDiff, setCommitDiff] = useState(null)
      const [detailHeight, setDetailHeight] = useState(340)
      const [diffHeight, setDiffHeight] = useState(340)
      const [diffExpanded, setDiffExpanded] = useState(false)
      const [groupFolders, setGroupFolders] = useState(true)
      // Repositories visible from the session folder; null while discovery runs.
      const [repos, setRepos] = useState(null)
      const [reposError, setReposError] = useState(null)
      const [repoRoot, setRepoRoot] = useState('')
      const [reposTick, setReposTick] = useState(0)
      // Branch and change counts per repository, for the repository list.
      const [overview, setOverview] = useState(null)
      const [overviewLoading, setOverviewLoading] = useState(false)
      const [focusIndex, setFocusIndex] = useState(0)
      const abortRef = useRef(null)
      const fetchAbortRef = useRef(null)
      const diffRestoreHeightRef = useRef(340)
      const rootRef = useRef(null)
      const scrollRef = useRef(null)
      const lastHashRef = useRef(null)

      useEffect(() => {
        if (fetchAbortRef.current !== null) {
          fetchAbortRef.current.abort()
          fetchAbortRef.current = null
        }
        setFetchingRemote(false)
        setFetchError(null)
        setFetchNotice(false)
        setData(null)
        setError(null)
        setLoading(true)
        setBranch('')
        setLimit(INITIAL_LIMIT)
        setWipDiff(null)
        setSelectedCommit(null)
        setCommitDiff(null)
        setRepos(null)
        setReposError(null)
        setRepoRoot('')
        setOverview(null)
        setDiffExpanded(false)
        setDiffHeight(340)
        setFocusIndex(0)
        lastHashRef.current = null
      }, [cwd])

      const refresh = useCallback(() => {
        setFetchError(null)
        setFetchNotice(false)
        setReposTick(value => value + 1)
        if (!cwd || repoRoot === '') {
          setTick(value => value + 1)
          return
        }
        setSpin(true)
        if (fetchAbortRef.current !== null) fetchAbortRef.current.abort()
        const controller = new AbortController()
        fetchAbortRef.current = controller
        setFetchingRemote(true)
        fetchJson('fetch', { cwd: repoRoot }, controller.signal).then(result => {
          if (controller.signal.aborted) return
          if (result !== null && result !== undefined && result.ok === true) {
            setFetchError(null)
            setFetchNotice(result.changed !== false)
          } else if (routeMissing(result)) {
            // An older Host without the fetch route: refresh local data silently.
            setFetchError(null)
            setFetchNotice(false)
          } else {
            setFetchError(result || { ok: false, message: t('emptyResponse') })
          }
        }).catch(failure => {
          if (controller.signal.aborted || (failure !== null && failure !== undefined && failure.name === 'AbortError')) return
          setFetchError({ ok: false, code: 'network', message: failure instanceof Error ? failure.message : String(failure) })
        }).finally(() => {
          if (controller.signal.aborted) return
          if (fetchAbortRef.current === controller) fetchAbortRef.current = null
          setFetchingRemote(false)
          setSpin(true)
          setTick(value => value + 1)
        })
      }, [cwd, repoRoot, t])
      const poll = useCallback(() => { setTick(value => value + 1) }, [])

      useEffect(() => {
        if (!fetchNotice) return undefined
        const timer = setTimeout(() => setFetchNotice(false), 2500)
        return () => clearTimeout(timer)
      }, [fetchNotice])

      useEffect(() => () => {
        if (fetchAbortRef.current !== null) fetchAbortRef.current.abort()
      }, [])

      // Discover which repositories the session folder exposes. A Host half
      // without the repos route is treated as a single-repository folder.
      useEffect(() => {
        if (!cwd) return undefined
        const controller = new AbortController()
        let alive = true
        fetchJson('repos', { cwd }, controller.signal).then(payload => {
          if (!alive) return
          if (payload !== null && payload !== undefined && payload.ok === true && Array.isArray(payload.repos)) {
            const list = payload.repos.filter(repo => repo !== null && repo !== undefined && typeof repo.root === 'string' && repo.root !== '')
            setRepos(list)
            setReposError(null)
            setRepoRoot(current => {
              if (list.some(repo => repo.root === current)) return current
              return list.length === 1 ? list[0].root : ''
            })
            return
          }
          if (routeMissing(payload)) {
            const name = cwd.split(/[\\/]/).filter(part => part !== '').pop() || cwd
            setRepos([{ root: cwd, name, rel: '', label: name }])
            setReposError(null)
            setRepoRoot(cwd)
            return
          }
          setRepos([])
          setReposError(payload || { ok: false, message: t('emptyResponse') })
        }).catch(failure => {
          if (!alive || (failure !== null && failure !== undefined && failure.name === 'AbortError')) return
          setRepos([])
          setReposError({ ok: false, code: 'network', message: failure instanceof Error ? failure.message : String(failure) })
        })
        return () => {
          alive = false
          controller.abort()
        }
      }, [cwd, reposTick])

      // The repository list shows one branch and working-tree count per
      // repository. A Host without the overview route lists them without counts.
      useEffect(() => {
        if (!cwd || repos === null || repos.length < 2 || repoRoot !== '') return undefined
        const controller = new AbortController()
        let alive = true
        setOverviewLoading(true)
        fetchJson('overview', { cwd }, controller.signal).then(payload => {
          if (!alive) return
          if (payload !== null && payload !== undefined && payload.ok === true && Array.isArray(payload.repos)) {
            setOverview(payload)
            return
          }
          setOverview(null)
        }).catch(failure => {
          if (!alive || (failure !== null && failure !== undefined && failure.name === 'AbortError')) return
          setOverview(null)
        }).finally(() => {
          if (alive) setOverviewLoading(false)
        })
        return () => {
          alive = false
          controller.abort()
        }
      }, [cwd, repos, repoRoot, reposTick, tick])

      // A different repository starts from a clean view; the repository list
      // drops any open graph, detail pane, or diff.
      useEffect(() => {
        setData(null)
        setError(null)
        setBranch('')
        setLimit(INITIAL_LIMIT)
        setSelectedCommit(null)
        setCommitDiff(null)
        setWipDiff(null)
        setFocusIndex(0)
        lastHashRef.current = null
        if (repoRoot !== '') setLoading(true)
      }, [repoRoot])

      useEffect(() => {
        if (!cwd || repoRoot === '') return undefined
        if (abortRef.current !== null) abortRef.current.abort()
        const controller = new AbortController()
        abortRef.current = controller
        let alive = true
        setFetching(true)
        fetchJson('data', {
          cwd: repoRoot,
          limit,
          branch: branch === '' ? undefined : branch,
          fresh: '1',
        }, controller.signal).then(payload => {
          if (!alive) return
          if (payload !== null && payload !== undefined && payload.ok === true) {
            setData(payload)
            setError(null)
          } else {
            setError(payload || { ok: false, message: t('emptyResponse') })
          }
        }).catch(failure => {
          if (!alive) return
          if (failure !== null && failure !== undefined && failure.name === 'AbortError') return
          setError({ ok: false, code: 'network', message: failure instanceof Error ? failure.message : String(failure) })
        }).finally(() => {
          if (!alive) return
          setFetching(false)
          setSpin(false)
          setLoading(false)
        })
        return () => {
          alive = false
          controller.abort()
        }
      }, [repoRoot, limit, branch, tick])

      useEffect(() => {
        if (!cwd || tab.visible !== true) return undefined
        const timer = setInterval(() => {
          if (document.visibilityState !== 'visible') return
          poll()
        }, REFRESH_MS)
        return () => clearInterval(timer)
      }, [cwd, tab.visible, poll])

      useEffect(() => {
        if (typeof tab.actions?.bindCommands !== 'function') return undefined
        return tab.actions.bindCommands({ refresh })
      }, [tab.actions, refresh])

      useEffect(() => {
        if (selectedCommit === null && wipDiff === null) return undefined
        const onKeyDown = event => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          setSelectedCommit(null)
          setCommitDiff(null)
          setWipDiff(null)
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => document.removeEventListener('keydown', onKeyDown, true)
      }, [selectedCommit, wipDiff])

      useEffect(() => {
        if (selectedCommit === null) return undefined
        lastHashRef.current = selectedCommit
        if (rootRef.current === null) return undefined
        const row = rootRef.current.querySelector(`[data-hash="${selectedCommit}"]`)
        if (row === null) return undefined
        const frame = requestAnimationFrame(() => row.scrollIntoView({ block: 'nearest' }))
        return () => cancelAnimationFrame(frame)
      }, [selectedCommit])

      useEffect(() => {
        if (selectedCommit !== null) return
        const hash = lastHashRef.current
        if (hash === null || rootRef.current === null) return
        const row = rootRef.current.querySelector(`[data-hash="${hash}"]`)
        if (row !== null && row !== undefined && typeof row.focus === 'function') row.focus({ preventScroll: true })
      }, [selectedCommit])

      useEffect(() => {
        if (data === null || branch === '') return
        const names = [...data.refs.heads, ...data.refs.remotes].map(ref => ref.name)
        if (!names.includes(branch)) setBranch('')
      }, [data, branch])

      const layout = useMemo(() => computeLayout(data === null ? [] : data.commits), [data])
      const scopes = useMemo(() => data === null
        ? new Map()
        : computeScopes(data.commits, data.refs, data.head.hash), [data])
      const laneWidth = Math.max(6, Math.min(LANE_W, Math.floor(160 / Math.max(1, layout.maxLanes))))
      const graphWidth = Math.min(190, GRAPH_PAD * 2 + Math.max(0, layout.maxLanes - 1) * laneWidth + 6)

      useEffect(() => {
        setFocusIndex(index => Math.min(index, Math.max(0, layout.rows.length - 1)))
      }, [layout.rows.length])

      const onRowsKeyDown = useCallback(event => {
        if (rootRef.current === null) return
        const rows = Array.from(rootRef.current.querySelectorAll('.gg-row'))
        const current = rows.indexOf(event.target)
        if (current === -1) return
        let next
        if (event.key === 'ArrowDown') next = Math.min(rows.length - 1, current + 1)
        else if (event.key === 'ArrowUp') next = Math.max(0, current - 1)
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = rows.length - 1
        else return
        event.preventDefault()
        rows[next].focus()
      }, [])

      if (!cwd) {
        return h('div', { className: 'gg-root' },
          h('div', { className: 'gg-center' },
            h('span', { className: 'gg-error-title' }, t('noWorkspace')),
            h('span', { className: 'gg-error-message' }, t('noWorkspaceHint'))))
      }

      const head = data === null ? null : data.head
      const heads = data === null ? [] : data.refs.heads
      const remotes = data === null ? [] : data.refs.remotes
      const atLimit = limit >= MAX_LIMIT
      const currentRepo = repos !== null && repoRoot !== '' ? repos.find(repo => repo.root === repoRoot) : undefined
      const repoName = currentRepo !== undefined && currentRepo.label !== undefined && currentRepo.label !== ''
        ? currentRepo.label
        : data !== null
          ? data.repo.name
          : repos === null || repos.length === 0 ? t('repo.label') : t('loading')
      // Several repositories open on a list of them; one repository opens its
      // graph directly. The back arrow returns from a repository to that list.
      const listMode = repos !== null && repos.length > 1 && repoRoot === ''
      // What replaces the graph while discovery, loading, or an error is in
      // effect; null shows the changes card, the commits, and the footer.
      const placeholder = repos === null
        ? h(LoadingView, { label: t('loading') })
        : repos.length === 0
          ? h(ErrorView, {
            error: reposError !== null ? reposError : { ok: false, code: 'not-a-repo', message: t('notRepoHint') },
            t,
            onRetry: () => setReposTick(value => value + 1),
          })
          : loading && data === null
            ? h(LoadingView, { label: t('loading') })
            : data === null && error !== null
              ? h(ErrorView, { error, t, onRetry: refresh })
              : data === null ? h(EmptyView, { label: t('empty') }) : null

      const summaryByRoot = new Map()
      if (overview !== null && Array.isArray(overview.repos)) {
        for (const entry of overview.repos) {
          if (entry !== null && entry !== undefined && typeof entry.root === 'string') summaryByRoot.set(entry.root, entry)
        }
      }
      const repoList = repos === null ? null : h('div', { className: 'gg-repo-rows' },
        repos.map(repo => {
          const summary = summaryByRoot.get(repo.root)
          const changes = summary !== undefined && summary.changes !== undefined && summary.changes !== null
            ? summary.changes
            : null
          const detached = summary !== undefined && summary.detached === true
          const repoBranch = summary !== undefined && typeof summary.branch === 'string' && summary.branch !== ''
            ? summary.branch
            : null
          const parts = changes !== null
            && typeof changes.created === 'number'
            && typeof changes.edited === 'number'
            && typeof changes.deleted === 'number'
            ? [
              { kind: 'created', letter: 'A', count: changes.created, label: t('repo.new') },
              { kind: 'edited', letter: 'M', count: changes.edited, label: t('repo.edited') },
              { kind: 'deleted', letter: 'D', count: changes.deleted, label: t('repo.deleted') },
            ].filter(part => part.count > 0)
            : []
          return h('button', {
            key: repo.root,
            type: 'button',
            className: 'gg-repo-row',
            title: repo.root,
            onClick: () => setRepoRoot(repo.root),
          },
          h(RepoIcon, { size: 14 }),
          h('span', { className: 'gg-repo-row-name' }, repo.label || repo.name || repo.root),
          parts.length > 0
            ? h('span', { className: 'gg-repo-row-stats' },
              parts.map(part => h('span', {
                key: part.kind,
                className: `gg-repo-stat is-${part.kind}`,
                title: `${part.label}: ${part.count}`,
                'aria-label': `${part.label}: ${part.count}`,
              }, `${part.letter}${part.count}`)))
            : changes !== null && changes.total === 0
              ? h('span', { className: 'gg-repo-row-count is-clean', title: t('repo.changes') }, '0')
              : changes !== null ? h('span', { className: 'gg-repo-row-count', title: t('repo.changes') }, String(changes.total)) : null,
          detached
            ? h('span', { className: 'gg-repo-row-branch' }, t('detached'))
            : repoBranch !== null ? h('span', { className: 'gg-repo-row-branch', title: repoBranch }, repoBranch) : null)
        }))

      const refreshButton = h('button', {
        type: 'button',
        className: 'gg-icon-button',
        onClick: refresh,
        title: t('refresh'),
        'aria-label': t('refresh'),
        disabled: fetching || fetchingRemote || (listMode && overviewLoading),
      }, spin || fetchingRemote || (listMode && overviewLoading) ? h('span', { className: 'gg-spinner gg-spinner-small' }) : h(RefreshIcon))

      const branchFilter = data !== null
        ? h('select', {
          className: 'gg-select',
          value: branch,
          title: t('filter.label'),
          'aria-label': t('filter.label'),
          onChange: event => setBranch(event.target.value),
        },
        h('option', { value: '' }, t('filter.all')),
        heads.length > 0
          ? h('optgroup', { label: t('filter.heads') },
            heads.map(ref => h('option', { key: `head:${ref.name}`, value: ref.name }, ref.name)))
          : null,
        remotes.length > 0
          ? h('optgroup', { label: t('filter.remotes') },
            remotes.map(ref => h('option', { key: `remote:${ref.name}`, value: ref.name }, ref.name)))
          : null)
        : null

      const backButton = repos !== null && repos.length > 1
        ? h('button', {
          type: 'button',
          className: 'gg-icon-button',
          onClick: () => setRepoRoot(''),
          title: t('repo.all'),
          'aria-label': t('repo.all'),
        }, h(BackIcon))
        : null

      const branchChip = head !== null && head.branch !== null
        ? h('span', { className: 'gg-branch', title: head.branch }, head.branch)
        : head !== null && head.detached ? h('span', { className: 'gg-branch' }, t('detached')) : null

      const aheadChip = head !== null && (head.ahead > 0 || head.behind > 0)
        ? h('span', { className: 'gg-ahead gg-ahead-toolbar' },
          head.ahead > 0 ? h('span', null, `↑ ${t('ahead', { n: head.ahead })}`) : null,
          head.behind > 0 ? h('span', null, `↓ ${t('behind', { n: head.behind })}`) : null)
        : null

      // The graph stays mounted while a detail pane is open, so closing the
      // pane restores the list's scroll and focus instead of re-reading it.
      const graphView = h('div', {
        className: 'gg-root',
        ref: rootRef,
      },
      h('div', { className: 'gg-toolbar' },
        listMode
          ? h(Fragment, null,
            h('span', { className: 'gg-repo' },
              h(FolderIcon, { size: 14 }),
              h('span', { className: 'gg-repo-name' }, t('repo.list'))),
            h('span', { className: 'gg-toolbar-spacer' }),
            refreshButton)
          : h(Fragment, null,
            backButton,
            h('span', { className: 'gg-repo', title: repoRoot },
              h(RepoIcon, { size: 14 }),
              h('span', { className: 'gg-repo-name' }, repoName)),
            branchChip,
            aheadChip,
            h('span', { className: 'gg-toolbar-spacer' }),
            branchFilter,
            refreshButton)),
      h('div', { className: 'gg-scroll', ref: scrollRef },
        listMode
          ? repoList
          : placeholder !== null
            ? placeholder
            : h(Fragment, null,
            fetchNotice
              ? h('div', { className: 'gg-fetch-note', role: 'status' }, t('fetch.done'))
              : null,
            fetchError !== null
              ? h('div', { className: 'gg-inline-error', role: 'status' },
                h('span', { title: fetchError.message || '' }, t('fetch.failed')),
                h('button', { type: 'button', className: 'gg-button', onClick: refresh }, t('error.retry')))
              : null,
            error !== null
              ? h('div', { className: 'gg-inline-error', role: 'status' },
                h('span', null, t('refresh.failed')),
                h('button', { type: 'button', className: 'gg-button', onClick: refresh }, t('error.retry')))
              : null,
            data.status.counts.total > 0
              ? h(WipCard, {
                data,
                open: wipOpen,
                onToggle: () => setWipOpen(value => !value),
                onDiff: (file, section) => {
                  lastHashRef.current = null
                  setSelectedCommit(null)
                  setCommitDiff(null)
                  setWipDiff({ file, section })
                },
                groupFolders: wipGroupFolders,
                onToggleGroup: () => setWipGroupFolders(value => !value),
                t,
              })
              : null,
            data.commits.length === 0
              ? h(EmptyView, { label: branch === '' ? t('empty') : t('empty.filtered') })
              : h('div', { className: 'gg-rows', onKeyDown: onRowsKeyDown },
                layout.rows.map((row, index) => h(CommitRow, {
                  key: row.commit.hash,
                  row,
                  index,
                  laneWidth,
                  graphWidth,
                  selected: selectedCommit === row.commit.hash,
                  scope: scopes.get(row.commit.hash) || 'local',
                  scopes,
                  positions: layout.positions,
                  tabIndex: index === focusIndex ? 0 : -1,
                  onFocus: setFocusIndex,
                  onOpen: commit => {
                    setWipDiff(null)
                    setCommitDiff(null)
                    setSelectedCommit(current => (current === commit.hash ? null : commit.hash))
                  },
                  t,
                }))),
            h('div', { className: 'gg-count' },
              data.truncated ? t('truncated', { n: data.limit }) : t('commits.count', { n: data.commits.length })),
            data.truncated
              ? h('div', { className: 'gg-footer' },
                h('button', {
                  type: 'button',
                  className: 'gg-button',
                  disabled: fetching || atLimit,
                  onClick: () => setLimit(value => Math.min(MAX_LIMIT, value + LIMIT_STEP)),
                }, atLimit ? t('limit.reached') : fetching ? t('loading') : t('more')))
              : null)),
      selectedCommit !== null
        ? commitDiff !== null
          ? h(CommitDiffPane, {
            key: `${selectedCommit}:${commitDiff.path}`,
            cwd: repoRoot,
            hash: selectedCommit,
            file: commitDiff,
            height: detailHeight,
            onResize: setDetailHeight,
            onBack: () => setCommitDiff(null),
            onClose: () => {
              setCommitDiff(null)
              setSelectedCommit(null)
            },
            t,
          })
          : h(CommitDetailPane, {
            key: selectedCommit,
            cwd: repoRoot,
            hash: selectedCommit,
            height: detailHeight,
            onResize: setDetailHeight,
            onClose: () => {
              setCommitDiff(null)
              setSelectedCommit(null)
            },
            onFileDiff: file => setCommitDiff(file),
            groupFolders,
            onToggleGroup: () => setGroupFolders(value => !value),
            t,
          })
        : wipDiff !== null
          ? h(WipDiffPane, {
            key: `${wipDiff.section}:${wipDiff.file.path}`,
            cwd: repoRoot,
            file: wipDiff.file,
            section: wipDiff.section,
            height: diffHeight,
            expanded: diffExpanded,
            onToggleExpand: () => {
              if (diffExpanded) {
                setDiffExpanded(false)
                setDiffHeight(diffRestoreHeightRef.current)
              } else {
                diffRestoreHeightRef.current = diffHeight
                setDiffExpanded(true)
                setDiffHeight(600)
              }
            },
            onResize: height => {
              setDiffExpanded(false)
              setDiffHeight(height)
            },
            onClose: () => {
              setWipDiff(null)
              if (diffExpanded) {
                setDiffExpanded(false)
                setDiffHeight(diffRestoreHeightRef.current)
              }
            },
            t,
          })
          : null)

      return graphView
    }

    /** The tab chip: branch glyph plus the captured title. */
    function GitGraphTitle({ useTabInfo }) {
      const info = useTabInfo()
      return h(Fragment, null,
        h('span', { className: 'gg-title-icon' }, h(BranchIcon, { size: 16 })),
        info.tab.title)
    }

    /** All plugin CSS, scoped under `gg-` and styled with host theme tokens. */
    const GIT_GRAPH_CSS = `
.gg-root { display:flex; flex-direction:column; height:100%; min-height:0; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-size:12px; line-height:1.4; }
.gg-toolbar { flex:0 0 auto; display:flex; align-items:center; gap:6px; padding:8px 10px; border-bottom:1px solid var(--dsw-alias-border-l2); flex-wrap:wrap; }
.gg-repo { display:inline-flex; align-items:center; gap:5px; min-width:0; font-weight:600; }
.gg-repo-name { max-width:150px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gg-branch { display:inline-flex; align-items:center; max-width:160px; padding:1px 7px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); font-size:11px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gg-toolbar-spacer { flex:1 1 auto; }
.gg-select { max-width:150px; height:24px; border-radius:6px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; font-size:11px; padding:0 4px; }
.gg-repo-rows { display:flex; flex-direction:column; padding:4px 0; }
.gg-repo-row { display:flex; align-items:center; gap:8px; width:100%; padding:8px 10px; border:0; background:transparent; color:inherit; font:inherit; text-align:left; cursor:pointer; }
.gg-repo-row:hover { background:var(--dsw-alias-interactive-bg-hover); }
.gg-repo-row:focus-visible { outline:1px solid var(--dsw-alias-border-selected); outline-offset:-1px; }
.gg-repo-row-name { flex:0 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:600; }
.gg-repo-row-branch { flex:0 1 auto; min-width:0; max-width:110px; margin-left:auto; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--dsw-alias-label-tertiary); font-size:10px; }
.gg-repo-row-stats { flex:0 0 auto; display:inline-flex; align-items:center; gap:6px; font-size:10px; font-weight:600; }
.gg-repo-stat.is-created { color:var(--dsw-alias-state-success-primary); }
.gg-repo-stat.is-edited { color:var(--dsw-alias-state-warn-primary); }
.gg-repo-stat.is-deleted { color:var(--dsw-alias-state-error-primary); }
.gg-repo-row-count { flex:0 0 auto; padding:0 6px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); font-size:10px; font-weight:600; }
.gg-repo-row-count.is-clean { color:var(--dsw-alias-label-tertiary); font-weight:400; }
.gg-icon-button { display:inline-flex; align-items:center; justify-content:center; width:24px; height:24px; padding:0; border:0; border-radius:6px; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; }
.gg-icon-button:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
.gg-icon-button:disabled { opacity:.6; cursor:default; }
.gg-scroll { flex:1 1 auto; min-height:0; overflow:auto; overscroll-behavior:contain; }
.gg-wip { border-bottom:1px solid var(--dsw-alias-border-l2); }
.gg-wip-head { display:flex; align-items:center; gap:2px; padding:0 6px 0 0; }
.gg-wip-toggle { flex:1 1 auto; min-width:0; display:flex; align-items:center; gap:8px; padding:8px 2px 8px 10px; border:0; background:transparent; color:inherit; font:inherit; text-align:left; cursor:pointer; }
.gg-wip-toggle:hover { background:var(--dsw-alias-interactive-bg-hover); }
.gg-wip-dot { flex:0 0 auto; width:10px; height:10px; border-radius:50%; border:1.5px dashed var(--dsw-alias-label-tertiary); }
.gg-wip-titles { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:1px; }
.gg-wip-title { font-weight:600; }
.gg-wip-sub { color:var(--dsw-alias-label-tertiary); font-size:11px; }
.gg-ahead { display:inline-flex; gap:8px; color:var(--dsw-alias-label-tertiary); font-size:10px; }
.gg-ahead-toolbar { padding:0 2px; white-space:nowrap; }
.gg-wip-body { padding:0 8px 8px; }
.gg-section-title { display:flex; align-items:center; gap:5px; width:100%; padding:5px 2px 3px; border:0; border-radius:4px; background:transparent; color:var(--dsw-alias-label-tertiary); font:inherit; font-size:10px; font-weight:600; text-transform:uppercase; letter-spacing:.05em; text-align:left; cursor:pointer; }
.gg-section-title:hover { background:var(--dsw-alias-interactive-bg-hover); }
.gg-section-count { margin-left:auto; font-weight:400; }
.gg-file { display:flex; align-items:center; gap:6px; width:100%; min-width:0; padding:3px 6px; border:0; border-radius:6px; background:transparent; color:inherit; font:inherit; text-align:left; cursor:pointer; }
.gg-file:hover { background:var(--dsw-alias-interactive-bg-hover); }
.gg-badge { flex:0 0 auto; width:16px; text-align:center; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:10px; font-weight:700; border-radius:4px; padding:1px 0; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); }
.gg-badge.is-modified,.gg-badge.is-typechange { color:var(--dsw-alias-state-warn-primary); }
.gg-badge.is-added,.gg-badge.is-untracked { color:var(--dsw-alias-state-success-primary); }
.gg-badge.is-deleted,.gg-badge.is-unmerged { color:var(--dsw-alias-state-error-primary); }
.gg-badge.is-renamed,.gg-badge.is-copied { color:var(--dsw-alias-brand-primary); }
.gg-file-path { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gg-file-stats { flex:0 0 auto; display:inline-flex; gap:5px; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:10px; }
.gg-add { color:var(--dsw-alias-state-success-primary); }
.gg-del { color:var(--dsw-alias-state-error-primary); }
.gg-rows { padding:4px 0; }
.gg-row { display:flex; align-items:center; width:100%; height:40px; min-height:40px; padding:0 8px 0 0; border:0; background:transparent; color:inherit; font:inherit; text-align:left; cursor:pointer; }
.gg-row:hover { background:var(--dsw-alias-interactive-bg-hover); }
.gg-row[data-selected="true"] { background:var(--dsw-alias-bg-layer-2); box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary); }
.gg-row[data-scope="remote"] .gg-main { opacity:.62; }
.gg-row[data-scope="remote"]:hover .gg-main, .gg-row[data-scope="remote"]:focus-visible .gg-main { opacity:1; }
.gg-row[data-head="true"] { background:var(--dsw-alias-bg-layer-2); }
.gg-row[data-head="true"] .gg-main { opacity:1; }
.gg-row[data-head="true"] .gg-subject { font-weight:600; }
.gg-row[data-head="true"] .gg-meta { color:var(--dsw-alias-label-secondary); }
.gg-graph-cell { flex:0 0 auto; display:flex; align-items:center; height:40px; }
.gg-main { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; justify-content:center; gap:1px; padding:3px 0; }
.gg-line { display:flex; align-items:center; gap:5px; min-width:0; }
.gg-subject { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gg-meta { color:var(--dsw-alias-label-tertiary); font-size:11px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gg-ref { flex:0 0 auto; display:inline-flex; align-items:center; gap:3px; max-width:120px; padding:0 5px; border:1px solid var(--ref-color,var(--dsw-alias-border-l2)); border-radius:4px; background:transparent; color:var(--dsw-alias-label-primary); font-size:10px; line-height:16px; overflow:hidden; }
.gg-ref-name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gg-ref-dot { flex:0 0 auto; width:5px; height:5px; border-radius:50%; background:var(--ref-color,var(--dsw-alias-label-tertiary)); }
.gg-ref.is-current { background:var(--dsw-alias-bg-layer-2); font-weight:600; }
.gg-ref.is-tag { border-style:dashed; }
.gg-ref.is-remote { opacity:.55; }
.gg-ref.is-remote:hover { opacity:1; }
.gg-row[data-scope="remote"] .gg-ref.is-remote { opacity:.9; }
.gg-fetch-note { padding:5px 10px; border-bottom:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-state-success-primary); font-size:11px; }
.gg-inline-error { display:flex; align-items:center; gap:8px; padding:6px 10px; border-bottom:1px solid var(--dsw-alias-border-l2); color:var(--dsw-alias-state-warn-primary); font-size:11px; }
.gg-inline-error > span { flex:1 1 auto; min-width:0; }
.gg-inline-error .gg-button { flex:0 0 auto; color:var(--dsw-alias-label-primary); }
.gg-count { padding:6px 10px; color:var(--dsw-alias-label-tertiary); font-size:10px; }
.gg-footer { padding:0 10px 16px; text-align:center; }
.gg-button { padding:3px 10px; border:1px solid var(--dsw-alias-border-l2); border-radius:6px; background:var(--dsw-alias-button-elevated-fill,transparent); color:var(--dsw-alias-label-primary); font:inherit; font-size:11px; cursor:pointer; }
.gg-button:hover { background:var(--dsw-alias-interactive-bg-hover); }
.gg-center { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px; padding:24px 16px; text-align:center; color:var(--dsw-alias-label-secondary); }
.gg-error-title { color:var(--dsw-alias-label-primary); font-weight:600; }
.gg-error-message { color:var(--dsw-alias-label-tertiary); font-size:11px; word-break:break-word; }
.gg-empty { color:var(--dsw-alias-label-tertiary); }
.gg-spinner { width:16px; height:16px; border:2px solid var(--dsw-alias-border-l2); border-top-color:var(--dsw-alias-brand-primary); border-radius:50%; animation:gg-spin .8s linear infinite; }
.gg-spinner-small { width:12px; height:12px; border-width:1.5px; }
@keyframes gg-spin { to { transform:rotate(360deg); } }
.gg-hash { font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:10px; word-break:break-all; }
.gg-message { margin:0; white-space:pre-wrap; word-break:break-word; font:inherit; font-size:12px; }
.gg-diff-wrap { flex:1 1 auto; min-height:0; overflow:auto; padding:8px 0 16px; }
.gg-diff-wrap:focus-visible { outline:1px solid var(--dsw-alias-border-selected); outline-offset:-1px; }
.gg-diff { margin:0; padding:0 10px; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:11px; line-height:1.5; white-space:pre-wrap; overflow-wrap:anywhere; tab-size:4; }
.gg-diff-line { display:block; min-height:1.5em; }
.gg-diff-line.is-add { color:var(--dsw-alias-state-success-primary); background:var(--dsw-alias-file-diff-added-bg); }
.gg-diff-line.is-del { color:var(--dsw-alias-state-error-primary); background:var(--dsw-alias-file-diff-deleted-bg); }
.gg-diff-line.is-hunk { color:var(--dsw-alias-brand-primary); }
.gg-diff-line.is-file { color:var(--dsw-alias-label-tertiary); }
.gg-diff-note { padding:6px 10px; color:var(--dsw-alias-label-tertiary); font-size:10px; }
.gg-detail { flex:0 0 auto; min-height:180px; max-height:75%; display:flex; flex-direction:column; border-top:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-base); }
.gg-detail-grip { flex:0 0 auto; position:relative; height:7px; cursor:row-resize; touch-action:none; }
.gg-detail-grip::after { content:''; position:absolute; left:50%; top:2px; width:32px; height:2px; margin-left:-16px; border-radius:999px; background:var(--dsw-alias-border-l2); }
.gg-detail-grip:hover { background:var(--dsw-alias-interactive-bg-hover); }
.gg-detail-grip:hover::after { background:var(--dsw-alias-brand-primary); }
.gg-detail-head { flex:0 0 auto; display:flex; align-items:center; gap:6px; padding:4px 8px; border-bottom:1px solid var(--dsw-alias-border-l1); }
.gg-detail-subject { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:600; }
.gg-detail-meta { flex:0 0 auto; padding:4px 8px; color:var(--dsw-alias-label-tertiary); font-size:10px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gg-detail-message { flex:0 0 auto; margin:0 8px 4px; font-size:11px; }
.gg-detail-message summary { cursor:pointer; color:var(--dsw-alias-label-tertiary); }
.gg-detail-message .gg-message { max-height:80px; overflow:auto; margin-top:4px; }
.gg-detail-files { flex:1 1 auto; min-height:0; overflow:auto; padding:2px 0 4px; border-top:1px solid var(--dsw-alias-border-l1); }
.gg-detail-files-head { display:flex; align-items:center; gap:6px; box-sizing:border-box; padding:2px 8px; color:var(--dsw-alias-label-tertiary); font-size:10px; font-weight:600; text-transform:uppercase; letter-spacing:.05em; }
.gg-detail-files-head .gg-count { margin-left:auto; padding:0; text-transform:none; letter-spacing:0; font-weight:400; }
.gg-detail-file { display:flex; align-items:center; gap:6px; box-sizing:border-box; width:100%; padding:2px 8px; border:0; background:transparent; color:inherit; font:inherit; text-align:left; cursor:pointer; }
.gg-detail-file:hover { background:var(--dsw-alias-interactive-bg-hover); }
.gg-detail-file-path { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gg-detail-folder { display:flex; align-items:center; gap:4px; box-sizing:border-box; width:100%; padding:2px 8px; border:0; background:transparent; color:var(--dsw-alias-label-secondary); font:inherit; text-align:left; cursor:pointer; }
.gg-detail-folder:hover { background:var(--dsw-alias-interactive-bg-hover); }
.gg-detail-folder-name { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gg-detail-folder-count { flex:0 0 auto; color:var(--dsw-alias-label-tertiary); font-size:10px; }
.gg-detail-note { padding:3px 8px; color:var(--dsw-alias-label-tertiary); font-size:10px; }
.gg-detail-empty { padding:8px; color:var(--dsw-alias-label-tertiary); }
.gg-detail-diff { flex:1 1 auto; min-height:0; display:flex; flex-direction:column; }
.gg-detail-diff > .gg-center { flex:1 1 auto; }
.gg-detail > .gg-center { flex:1 1 auto; }
.gg-title-icon { display:inline-flex; align-items:center; margin-right:5px; vertical-align:-2px; }
`

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)

        ctx.effect(() => {
          if (typeof document === 'undefined' || document.head === null) return undefined
          const style = document.createElement('style')
          style.setAttribute('data-git-graph', '')
          style.textContent = GIT_GRAPH_CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'git-graph: stylesheet')

        ctx.effect(() => ctx.locale.register(NS, { en: EN, ru: RU, zh: ZH }), 'git-graph: dictionaries')

        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: ID,
          kind: KIND,
          priority: 'extension',
          title: () => t('type.label'),
          guide: [{
            id: 'graph',
            order: 30,
            commandId: 'git.graph',
            title: () => t('guide.title'),
            description: () => t('guide.description'),
            icon: GuideArtworkGitGraph,
          }],
        }), 'git-graph: tab type')

        ctx.inject(['shortcuts'], shortcutsCtx => {
          shortcutsCtx.effect(() => shortcutsCtx.shortcuts.register({
            id: 'git.graph',
            label: () => t('shortcut.label'),
            aliases: [
              'git graph', 'commits', 'branches',
              'граф git', 'коммиты', 'ветки',
              'git 图谱', '提交', '分支',
            ],
            defaults: {
              'desktop:windows': { code: 'KeyG', modifiers: ['primary', 'shift'] },
              'desktop:macos': { code: 'KeyG', modifiers: ['primary', 'shift'] },
              'desktop:linux': { code: 'KeyG', modifiers: ['primary', 'shift'] },
              'web:windows': { code: 'KeyG', modifiers: ['primary', 'shift'] },
              'web:macos': { code: 'KeyG', modifiers: ['primary', 'shift'] },
            },
            regions: ['page', 'editable', 'terminal'],
            modals: [],
            resolve: ({ target: element }) => {
              const target = ctx.sidebarRight.commandTarget(element)
              if (target === undefined) return { status: 'blocked', reason: t('shortcut.noSession') }
              return {
                status: 'handled',
                run: () => { ctx.sidebarRight.openTabFromTarget(KIND, target) },
              }
            },
          }), 'git-graph: shortcut')
        })

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: ID,
          locale: NS,
        }, GitGraphTab)), 'git-graph: tab body')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: ID,
          locale: NS,
        }, GitGraphTitle)), 'git-graph: tab title')
      },
    }
  },
})

import '../styles/workspace.css'
import '../styles/twins.css'
import '../styles/transfer.css'
import '../styles/retry.css'
import { openLearning, saveSubmission } from '../learning/panel'
import { backups } from '../learning/backup'
import { interviewBank } from '../interview/bank'
import { mountInterview } from '../interview/panel'
import { mountChat } from '../chat/panel'
import { runPython } from '../../execution/runner'
import { mountGhost } from '../editor/ghost'
import { editor } from '../editor/python'
import { get, el, icon, button, modal, pressed, split, mountIcons, toast } from '../components/ui'
import {
  ApiError,
  company,
  filename,
  reviewerId,
  interviewId,
  connect,
  authenticate,
  request,
  type Problem,
  type Snapshot,
  type Draft,
  type Summary,
  type SavedReference,
  type Solution,
  type Receipt,
} from '../components/practice'
import { adjacentProblem, browseProblems } from '../components/library'
import { keyboard } from '../components/shortcuts'
import { describe, setSummary, solutions, timeline, codeBox } from '../components/lesson'
import { panel } from '../components/cases'
import { mountExam } from '../sessions/exam'
import { mountStudy } from '../sessions/study'
import { type Home } from '../sessions/types'

mountIcons()
const message = (err: unknown) => (err instanceof Error ? err.message : 'Unable to finish this action.')
const narrow = matchMedia('(max-width: 760px)')
const trayPreference = 'practice.tests'
const firstFailure = (record?: Snapshot) => Math.max(0, record?.results.findIndex((r) => !r.passed) ?? 0)

function start(initial: Problem, home: Home) {
  let problem = initial
  let ref = '/problems/' + encodeURIComponent(problem.id)
  const draftKey = () => 'pending:' + problem.id + ':' + problem.version
  let storageKey = draftKey() + (problem.retry ? ':retry:' + problem.attemptId : '')
  let pane = 'description',
    write = false,
    busy = false,
    replacing = false,
    ignore = false
  let recent = problem.history.find((s) => s.action !== 'reset' && s.status !== 'running')
  let collapsed = false
  try {
    collapsed = localStorage.getItem(trayPreference) === 'closed'
  } catch {}
  let showResults = collapsed && !!recent && recent.attemptId === problem.attemptId
  let caseIndex = showResults ? firstFailure(recent) : 0
  let controller: AbortController | undefined
  let pendingSave: Promise<void> | undefined
  let timer: number, conflict: Draft | undefined, restoredFrom: string | undefined
  const discussion = () => problem.variant === 'discussion'
  let interview: ReturnType<typeof mountInterview> | undefined
  const editorDraft = () =>
    discussion() ? { ...problem.draft, code: '', anchor: 0, head: 0 } : problem.draft
  const editorState = editor(get('editor'), editorDraft(), changed)
  const btn = (id: string) => get<HTMLButtonElement>(id)
  const ghost = mountGhost(
    editorState.view,
    btn('ghost'),
    async () => {
      const owner = problem
      const allowed = () =>
        owner === problem &&
        !owner.retry &&
        !discussion() &&
        !replacing &&
        !conflict &&
        !document.body.classList.contains('retry-elsewhere')
      if (!allowed() || busy) throw Error('Finish your current check or edit first.')
      await flush()
      if (!allowed()) return []
      const { revision } = owner.draft
      const result = await request<{ solutions: Solution[]; saved: SavedReference[] }>(
        ref + '/solutions',
        {
          attemptId: owner.attemptId,
          revision,
          forGhost: true,
        },
      )
      if (!allowed()) return []
      owner.assisted = true
      setSummary(owner)
      return [...result.saved.map((s) => ({ ...s, saved: true })), ...result.solutions].map((s) => ({
        ...s,
        starter: owner.starter,
        problemId: owner.id,
      }))
    },
    (request) => {
      toggleChat(true)
      chat.adaptGhost(request)
    },
  )
  get('workspaceHeader').hidden = false
  get('workspace').hidden = false
  get('opening').hidden = true

  const chat = mountChat(
    get('chat'),
    () => {
      if (discussion()) return { problem, selection: '' }
      const { code, anchor, head } = editorState.snapshot()
      const sameResult =
        recent &&
        !recent.stale &&
        recent.attemptId === problem.attemptId &&
        recent.revision === problem.draft.revision &&
        recent.code === code
      const activeCase = collapsed
        ? undefined
        : showResults
          ? sameResult
            ? recent?.results[caseIndex]
            : undefined
          : problem.examples[caseIndex]
      return {
        problem,
        selection: code.slice(Math.min(anchor, head), Math.max(anchor, head)),
        caseId: activeCase?.id,
        caseNumber: activeCase ? caseIndex + 1 : undefined,
      }
    },
    async () => {
      if (replacing) throw Error('Finish switching problems first.')
      await flush()
      if (conflict || replacing) throw Error('Save the current draft before asking.')
    },
    () => toggleChat(false, true),
    () => {
      problem.assisted = true
      if (!discussion()) setSummary(problem)
    },
    {
      async open(id) {
        if (busy || replacing || problem.retry || conflict)
          throw Error('Finish checking or saving your draft first.')
        if (overlay()) toggleChat(false)
        await loadProblem(id)
      },
      guide: (code, turnId) => {
        if (ghost.useProposal(code, turnId) && overlay()) toggleChat(false)
      },
      async apply(owner, previous, code) {
        if (
          problem !== owner ||
          busy ||
          replacing ||
          problem.retry ||
          conflict ||
          document.body.classList.contains('retry-elsewhere') ||
          owner.draft.code !== previous ||
          editorState.snapshot().code !== previous
        )
          throw Error('Your work changed. Ask again before applying the edit.')
        editorState.replace(code)
        owner.assisted = true
        setSummary(owner)
        await flush()
        if (overlay()) toggleChat(false)
        mobile(true)
        focusEditor()
      },
    },
  )
  function showInterview() {
    const visible = discussion()
    document.body.classList.toggle('discussing', visible)
    get('codingArea').hidden = visible
    get('interview').hidden = !visible
    get('mobile').hidden = visible
    if (!visible) return
    document.title = 'Signal interview · Prometheus Practice'
    const current = problem
    interview = mountInterview(get('interview'), current, {
      changed: () => chat.changed(),
      async save(code) {
        if (problem !== current) throw Error('The rehearsal has changed.')
        current.draft = await request<Draft>(
          '/drafts/' + current.draft.id,
          {
            code,
            anchor: 0,
            head: 0,
            expectedRevision: current.draft.revision,
          },
          'PATCH',
        )
      },
      restart: () => loadProblem(current.id, true),
      openCoding: () => loadProblem(reviewerId),
      exit: () => {
        let destination = 'original:P-01'
        try {
          destination = sessionStorage.getItem('practice.returnTo') || destination
        } catch {}
        loadProblem(destination)
      },
      ask: (text) => {
        toggleChat(true, true)
        chat.compose(text)
      },
    })
    interview.focus()
  }
  function toggleChat(open: boolean, interactive = false) {
    if (problem.retry) open = false
    document.body.classList.toggle('chat-open', open)
    chat.alien.changeVisibility(open)
    if (!open) document.body.classList.remove('chat-large')
    get('assistant').setAttribute('aria-expanded', String(open))
    if (open) {
      chat.reveal()
      if (interactive) chat.focus()
    } else if (interactive) {
      if (interview) interview.focus()
      else if (narrow.matches && !write) get('read').focus()
      else focusEditor()
    }
    if (interactive)
      try {
        localStorage.setItem('practice.chat', open ? 'open' : 'hidden')
      } catch {}
    editorState.view.requestMeasure()
  }
  const chatOpen = () => document.body.classList.contains('chat-open')
  const smallScreen = matchMedia('(max-width: 1100px)')
  smallScreen.addEventListener('change', (e) => {
    if (!document.body.classList.contains('chat-large') && !get('chat').contains(document.activeElement)) {
      if (e.matches) toggleChat(false)
      else if (!get('workspace').classList.contains('focused')) {
        try {
          toggleChat(localStorage.getItem('practice.chat') !== 'hidden')
        } catch {}
      }
    }
  })
  const overlay = () =>
    smallScreen.matches ||
    get('workspace').classList.contains('focused') ||
    document.body.classList.contains('chat-large')
  get('assistant').onclick = () => toggleChat(!chatOpen(), true)
  function position() {
    const { head } = editorState.view.state.selection.main
    const line = editorState.view.state.doc.lineAt(head)
    get('position').textContent = 'Ln ' + line.number + ', Col ' + (head - line.from + 1)
    get('tray').classList.toggle(
      'older',
      !!recent &&
        (recent.stale ||
          recent.attemptId !== problem.attemptId ||
          recent.revision !== problem.draft.revision ||
          recent.code !== editorState.view.state.doc.toString()),
    )
    if (collapsed && !busy) verdict()
  }
  function saveStatus(kind: 'saved' | 'pending' | 'failed') {
    const el = get('saveState')
    el.dataset.state = kind
    el.replaceChildren()
    if (kind === 'saved') el.append(icon('cloud'), 'Saved')
    else el.textContent = kind === 'pending' ? 'Saving…' : 'Unsaved'
  }
  function unsaved() {
    if (discussion()) return false
    const value = editorState.snapshot(),
      last = problem.draft
    return (
      !!restoredFrom || value.code !== last.code || value.head !== last.head || value.anchor !== last.anchor
    )
  }
  function changed(doc: boolean) {
    if (ignore || discussion()) return
    if (doc) chat.changed()
    else chat.selection()
    position()
    if (doc || restoredFrom)
      try {
        sessionStorage.setItem(
          storageKey,
          JSON.stringify({ ...editorState.snapshot(), restoredFrom, id: problem.draft.id }),
        )
      } catch {
        /* The database is authoritative. Keep the page open if a save fails. */
      }
    if (!unsaved())
      try {
        sessionStorage.removeItem(storageKey)
      } catch {}
    clearTimeout(timer)
    if (doc) saveStatus(unsaved() ? 'pending' : 'saved')
    timer = window.setTimeout(() => flush().catch(() => {}), doc ? 275 : 450)
  }
  function exportCode(code: string, name = filename(problem) + '.py') {
    const link = el('a')
    link.href = URL.createObjectURL(new Blob([code], { type: 'text/x-python' }))
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 2000)
  }
  function notice(error: unknown) {
    if (error instanceof ApiError && error.current) conflict = error.current
    const bar = get('notice')
    bar.hidden = false
    bar.replaceChildren(el('span', '', message(error)))
    if (conflict) {
      bar.append(
        button('Compare', compare, 'small'),
        button('Download mine', () => exportCode(editorState.snapshot().code), 'small'),
      )
    } else {
      if (unsaved()) bar.append(button('Retry', () => flush().catch(() => {}), 'small'))
      bar.append(button('Dismiss', () => (bar.hidden = true), 'small'))
    }
  }
  function compare() {
    if (!conflict) return
    const other = conflict
    const actions = el('div', 'row')
    const dialog = modal(
      'Different drafts',
      el('p', '', 'Saved version'),
      codeBox(other.code),
      el('p', '', 'Your open editor'),
      codeBox(editorState.snapshot().code),
      actions,
    )
    actions.append(
      button('Download mine', () => exportCode(editorState.snapshot().code), 'outline'),
      button(
        'Use saved',
        () => {
          exportCode(editorState.snapshot().code, filename(problem) + '_local.py')
          try {
            sessionStorage.removeItem(storageKey)
          } catch {}
          ignore = true
          location.reload()
        },
        'outline',
      ),
    )
    if (other.id === problem.draft.id)
      actions.append(
        button(
          'Keep mine',
          () => {
            exportCode(other.code, filename(problem) + '_previous.py')
            problem.draft = other
            conflict = undefined
            dialog.close()
            flush().catch(() => {})
          },
          'primary',
        ),
      )
  }
  async function save() {
    try {
      while (unsaved()) {
        if (conflict) throw Error('Resolve the draft conflict before continuing.')
        const restore = restoredFrom
        const draft = await request<Draft>(
          '/drafts/' + problem.draft.id,
          {
            ...editorState.snapshot(),
            expectedRevision: problem.draft.revision,
            restoredFrom: restore,
          },
          'PATCH',
        )
        problem.draft = draft
        if (restore) {
          problem.assisted = true
          setSummary(problem)
          restoredFrom = undefined
        }
      }
      saveStatus('saved')
      try {
        sessionStorage.removeItem(storageKey)
      } catch {}
      get('notice').hidden = true
      position()
    } catch (error) {
      saveStatus('failed')
      notice(error)
      throw error
    }
  }
  async function flush(): Promise<void> {
    if (interview) return interview.flush()
    clearTimeout(timer)
    if (!pendingSave && !unsaved() && !conflict) return
    if (!pendingSave)
      pendingSave = save().finally(() => {
        pendingSave = undefined
      })
    await pendingSave
    if (unsaved()) return flush()
  }
  function recover() {
    let pending
    try {
      pending = JSON.parse(sessionStorage.getItem(storageKey) || 'null')
    } catch {
      return
    }
    if (problem.retry && (pending?.id !== problem.draft.id || pending?.restoredFrom)) return
    if (typeof pending?.code !== 'string' || (pending.code === problem.draft.code && !pending.restoredFrom))
      return
    const actions = el('div', 'row')
    const dialog = modal(
      'Unsaved draft found',
      el('p', '', 'This tab also has an unconfirmed edit.'),
      codeBox(pending.code),
      actions,
    )
    actions.append(
      button('Download', () => exportCode(pending.code), 'outline'),
      button(
        'Use saved',
        () => {
          sessionStorage.removeItem(storageKey)
          dialog.close()
        },
        'outline',
      ),
      button(
        'Recover edit',
        () => {
          dialog.close()
          restoredFrom = pending.restoredFrom
          editorState.replace(pending.code)
          changed(true)
        },
        'primary',
      ),
    )
  }
  window.addEventListener('beforeunload', (e) => {
    if (!ignore && (unsaved() || busy)) {
      e.preventDefault()
      e.returnValue = true
    }
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && unsaved()) flush().catch(() => {})
  })
  const savePass = button('Save', () => {
    const record = recent
    const owner = problem
    const current = () => owner === problem && !owner.retry && !discussion() &&
      !document.body.matches('.independent,.protectedExam,.retry-elsewhere')
    if (!record || !current() || busy || replacing) return
    if (conflict) return compare()
    saveSubmission(owner, record, get('tray').classList.contains('older'), flush, current, (name) => {
      toast('Saved “' + name + '” · Review → Saved solutions')
      ghost.addSaved(name, record.code)
      if (pane === 'solutions') void openPane('solutions')
    })
  }, 'small', 'bookmark')
  savePass.id = 'saveSolution'
  savePass.append(el('span', '', ' solution'))
  savePass.ariaLabel = 'Save solution'
  savePass.setAttribute('aria-haspopup', 'dialog')
  function placeSaveAction() {
    savePass.remove()
    if (!recent || recent.action !== 'submit' || recent.status !== 'passed' || recent.stale ||
        problem.retry || discussion() || (!showResults && (!collapsed || recent.attemptId !== problem.attemptId))) return
    savePass.title = 'Save passing submission · Revision ' + recent.revision
    const parent = collapsed ? get('runOutcome') : get('testBody').querySelector('.verdict')
    parent?.append(savePass)
  }
  function refreshPanel() {
    panel(problem, recent, showResults, caseIndex, (i) => {
      caseIndex = i
      refreshPanel()
      get('testBody').querySelectorAll<HTMLButtonElement>('.case')[i]?.focus()
    })
    placeSaveAction()
    if (
      !problem.retry &&
      showResults &&
      recent?.action === 'submit' &&
      recent.status === 'passed' &&
      !recent.stale &&
      recent.attemptId === problem.attemptId &&
      problem.draft.revision === recent.revision
    ) {
      const ask = button('Time & space', () => review('complexity'), 'small')
      ask.id = 'complexityPrompt'
      ask.title = 'Explain your solution’s time and auxiliary space'
      get('testBody').querySelector('.verdict')?.append(ask)
    }
    position()
  }
  // Run, Submit, navigation and history refreshes can change the contents.
  // Only a deliberate toggle changes the learner's preferred panel state.
  function chooseTray(visible: boolean, results = showResults) {
    collapsed = !visible
    try {
      localStorage.setItem(trayPreference, visible ? 'open' : 'closed')
    } catch {
      toast('Test panel preference will last until this page closes.')
    }
    tray(results)
  }
  function tray(results = showResults) {
    if (results !== showResults) caseIndex = 0
    showResults = results
    get('coding').classList.toggle('collapsed', collapsed)
    btn('collapse').title = collapsed ? 'Expand test panel (Ctrl + T)' : 'Collapse test panel (Esc)'
    btn('collapse').ariaLabel = btn('collapse').title
    btn('collapse').setAttribute('aria-controls', 'testBody')
    btn('collapse').setAttribute('aria-expanded', String(!collapsed))
    get('traySplit').tabIndex = collapsed ? -1 : 0
    if (collapsed) {
      pressed(get('cases'), !showResults)
      pressed(get('results'), showResults)
      get('testBody').replaceChildren()
      placeSaveAction()
      position()
    } else {
      refreshPanel()
      if (!busy) verdict()
    }
    editorState.view.requestMeasure()
  }
  function mobile(code: boolean) {
    write = code
    pressed(get('read'), !write)
    pressed(get('write'), write)
    get('workspace').classList.toggle('writing', write)
    editorState.view.requestMeasure()
  }
  function focusEditor() {
    mobile(true)
    editorState.view.focus()
  }
  let temporaryLesson = false
  function layout(focus: boolean, persist = true) {
    pressed(get('standard'), !focus)
    pressed(get('focus'), focus)
    get('workspace').classList.toggle('focused', focus)
    if (focus) {
      if (chatOpen()) toggleChat(false)
      focusEditor()
    }
    if (!persist) return
    temporaryLesson = false
    try {
      localStorage.setItem('layout', focus ? 'focus' : 'standard')
    } catch {}
  }
  function showRecord(record: Snapshot, inspect = false) {
    recent = record
    caseIndex = firstFailure(record)
    showResults = true
    if (inspect && collapsed) chooseTray(true)
    else tray()
    mobile(true)
    get('testBody').scrollTop = 0
  }
  function restore(s: Snapshot) {
    if (problem.retry) return
    if (busy || replacing) return toast('Finish the current run first.')
    if (conflict) {
      compare()
      return
    }
    restoredFrom = s.id
    editorState.replace(s.code)
    changed(true)
    flush()
      .then(() => toast('Restored to editor · Undo with ⌘Z'))
      .catch(() => {})
    focusEditor()
  }
  function cleanCode() {
    if (problem.retry || discussion() || replacing || stepping || busy) return
    if (document.body.matches('.retry-elsewhere,.protectedExam')) return
    if (conflict) return compare()
    toEditor()
    const starter = problem.starter
    if (editorState.view.state.doc.toString() === starter) return toast('Already at the starter code.')
    // Use the same starting point as starter_selection. In Jun Li class
    // exercises, also select the first pass so typing replaces only that stub.
    const placeholder = company(problem) ? starter.indexOf('raise NotImplementedError') : -1
    const gap = problem.id.startsWith('junli:') ? /^ +(pass)?$/m.exec(starter) : null
    const head = gap ? gap.index + gap[0].length : starter.length
    const anchor = placeholder >= 0 ? placeholder : head - (gap?.[1]?.length ?? 0)
    editorState.replace(starter, anchor, head)
    toast('Starter code restored · Undo with ⌘Z')
  }
  async function openPane(id: string) {
    if (problem.retry && id !== 'description') return
    pane = id
    for (const k of ['description', 'solutions', 'history']) pressed(get(k), k === pane)
    get('article').scrollTop = 0
    if (id === 'description')
      describe(problem, (index) => {
        // The examples are the public prefix of every coding suite.
        caseIndex = index
        showResults = false
        tray()
        get('testBody').scrollTop = 0
      })
    if (id === 'history') {
      timeline(problem.history, restore, (record) => showRecord(record, true))
      if (problem.id.startsWith('junli:'))
        get('article').prepend(button('Jun Li history', () => transfer(true), 'outline', 'clock'))
    }
    if (id === 'solutions') {
      const current = problem.attemptId
      get('article').replaceChildren(el('p', 'muted', 'Opening solutions…'))
      try {
        const result = await request<{ solutions: Solution[]; hints: string[]; followups: string[]; saved?: SavedReference[] }>(
          ref + '/solutions',
          { attemptId: current },
        )
        if (current !== problem.attemptId) return
        problem.assisted = true
        setSummary(problem)
        if (pane === id) solutions(result.solutions, result.hints, result.followups, result.saved)
      } catch (e) {
        if (pane === id) get('article').textContent = message(e)
      }
    }
  }
  function verdict() {
    const status = get('runStatus')
    const previous = get('tray').classList.contains('older')
    const current = recent?.attemptId === problem.attemptId
    const outcome =
      !collapsed || !recent || (!current && !showResults) ? '' : previous ? 'older' : recent.status
    if (status.dataset.outcome === outcome && status.dataset.action === (recent?.action || '')) return
    status.dataset.outcome = outcome
    status.dataset.action = recent?.action || ''
    const examples = recent?.action === 'run'
    const labels: Record<string, string> = {
      passed: examples ? 'Run passed' : 'Passed',
      failed: examples ? 'Run failed' : 'Failed',
      older: 'Earlier draft',
      timeout: 'Timed out',
      cancelled: 'Stopped',
      error: 'Error',
    }
    status.textContent = outcome ? labels[outcome] || 'Unchecked' : ''
  }
  function running(active: boolean) {
    busy = active
    navigationState()
    btn('leaveRetry').disabled = active
    btn('review').disabled = active
    savePass.disabled = active
    btn('clean').disabled = active
    btn('reset').disabled = active
    get('run').hidden = get('submit').hidden = active
    get('stop').hidden = !active
    btn('stop').disabled = false
    if (active) delete get('runStatus').dataset.outcome
  }
  async function execute(submit: boolean) {
    if (busy || replacing || discussion()) return
    running(true)
    controller = new AbortController()
    const { signal } = controller
    let receipt: Receipt | undefined, record: Snapshot | undefined
    const update = (status: string) => (get('runStatus').textContent = status)
    update('Saving draft…')
    try {
      await flush()
      const draft = problem.draft
      signal.throwIfAborted()
      receipt = await request<Receipt>(submit ? '/submissions' : '/runs', {
        attemptId: problem.attemptId,
        revision: draft.revision,
      })
      signal.throwIfAborted()
      const outputs = await runPython(draft.code, receipt.cases, signal, update, receipt.runner)
      await flush()
      signal.throwIfAborted()
      btn('stop').disabled = true
      update('Checking answers…')
      record = await request<Snapshot>('/runs/' + receipt.id + '/finish', { outputs })
    } catch (e) {
      if (receipt) {
        const status = signal.aborted
          ? 'cancelled'
          : e instanceof Error && e.name === 'TimeoutError'
            ? 'timeout'
            : 'error'
        try {
          record = await request<Snapshot>('/runs/' + receipt.id + '/cancel', {
            status,
            message: status === 'cancelled' ? 'Stopped by you.' : message(e).slice(0, 500),
          })
        } catch (err) {
          notice(err)
        }
      } else if (signal.aborted) toast('Stopped before execution.')
      else notice(e)
    } finally {
      controller = undefined
      running(false)
      if (!record) verdict()
    }
    if (!record) return
    problem.history = [record, ...problem.history.filter((r) => r.id !== record!.id)].slice(0, 50)
    const passed = record.action === 'submit' && record.status === 'passed' && !record.stale
    const milestone = passed && !problem.solved
    if (passed) problem.solved = true
    if (passed && record.retry && !record.assisted) {
      syncRetry(false)
      storageKey = draftKey()
      chat.resume()
      const owner = problem
      request<Problem>(ref)
        .then((latest) => {
          if (
            owner === problem &&
            latest.attemptId === problem.attemptId &&
            problem.history[0]?.id === record?.id
          ) {
            problem.history = latest.history
            if (pane === 'history') void openPane('history')
          }
        })
        .catch(() => toast('Reopen the problem to refresh earlier history.'))
      toast('Independent retry passed. Coaching is available again.')
    }
    setSummary(problem)
    if (pane === 'history') openPane('history')
    showRecord(record)
    if (
      !record.retry &&
      !record.stale &&
      record.action === 'submit' &&
      ['passed', 'failed'].includes(record.status)
    )
      chat.submitted(passed)
    if (milestone || (passed && record.retry)) chat.alien.win()
  }
  function remember() {
    try {
      sessionStorage.setItem('practice.problem', problem.id)
      localStorage.setItem('practice.problem', problem.id)
    } catch {}
  }

  async function loadProblem(target: string, reset = false, writeNow = false) {
    if (problem.retry) return
    if (busy || replacing) return toast('Stop the current run before changing exercises.')
    if (conflict) {
      compare()
      return
    }
    if (!reset && target === problem.id) {
      if (interview) interview.focus()
      else openPane('description')
      return
    }
    replacing = true
    clearTimeout(timer)
    const view = editorState.view
    view.contentDOM.setAttribute('inert', '')
    get('interview').inert = true
    try {
      await flush()
      const path = '/problems/' + encodeURIComponent(target)
      const next = reset
        ? await request<Problem>(path + '/reset', {
            attemptId: problem.attemptId,
            revision: problem.draft.revision,
          })
        : await request<Problem>(path)
      if (!discussion() && next.id === interviewId) {
        try {
          sessionStorage.setItem('practice.returnTo', problem.id)
        } catch {}
      }
      interview?.dispose()
      interview = undefined
      ghost.reset()
      problem = next
      ref = path
      storageKey = draftKey()
      remember()
      ignore = true
      editorState.switchDraft(editorDraft(), reset)
      ignore = false
      recent = problem.history.find((s) => s.action !== 'reset' && s.status !== 'running')
      showResults = collapsed && !!recent && recent.attemptId === problem.attemptId
      caseIndex = showResults ? firstFailure(recent) : 0
      showInterview()
      chat.navigate()
      if (discussion()) {
        if (reset) toast('Previous rehearsal saved in History.')
        return
      }
      setSummary(problem)
      openPane('description')
      get('notice').hidden = true
      saveStatus('saved')
      tray()
      get('testBody').scrollTop = 0
      if (reset) toast('Fresh attempt. Previous code saved in History.')
    } catch (e) {
      if (discussion()) toast(message(e))
      else notice(e)
      return
    } finally {
      get('interview').inert = false
      interview?.focus()
      ignore = false
      view.contentDOM.removeAttribute('inert')
      replacing = false
    }
    if (temporaryLesson) toEditor()
    else if (!narrow.matches || reset || writeNow) focusEditor()
    else mobile(false)
    recover()
  }
  function twin(variant: string) {
    if (problem.twinId && problem.variant !== variant) loadProblem(problem.twinId)
  }
  async function progress(change: Partial<Summary>) {
    const oldId = problem.id
    btn('flag').disabled = btn('rate').disabled = true
    try {
      const next = await request<Summary>(ref + '/progress', change, 'PATCH')
      if (oldId !== problem.id) return
      problem.flagged = next.flagged
      problem.rating = next.rating
      setSummary(problem)
      toast(
        'rating' in change
          ? btn('rate').title.split(' ·')[0]
          : next.flagged
            ? 'Flagged for practice'
            : 'Practice flag removed',
      )
    } catch (e) {
      notice(e)
    } finally {
      btn('flag').disabled = btn('rate').disabled = false
    }
  }
  function bank(resumeId?: string) {
    if (problem.retry || document.body.classList.contains('retry-elsewhere')) return
    interviewBank(
      browse,
      async (id) => {
        const owner = problem
        try {
          const { card, attempt } = await request<{
            card: { title: string; company: string }
            attempt: { revision: number; stage: string }
          }>('/interviews/' + encodeURIComponent(id))
          if (problem !== owner || problem.retry || document.body.classList.contains('retry-elsewhere'))
            return
          toggleChat(true, true)
          if (
            !chat.rehearse({
              id,
              title: card.company + ' · ' + card.title,
              revision: attempt.revision,
              stage: attempt.stage,
              back: () => bank(id),
            })
          )
            bank(id)
        } catch (e) {
          toast(message(e))
        }
      },
      resumeId,
      (id) => {
        if (overlay()) toggleChat(false)
        layout(false)
        mobile(false)
        void loadProblem(id)
      },
    )
  }
  function browse() {
    if (problem.retry) return
    browseProblems(
      problem.id,
      (id) => {
        if (overlay()) toggleChat(false)
        layout(false)
        mobile(false)
        loadProblem(id)
      },
      () => bank(),
    )
  }
  get<HTMLSelectElement>('otherClassics').onchange = (event) => {
    const id = (event.currentTarget as HTMLSelectElement).value
    if (!problem.retry && id !== problem.id && problem.versions.some((p) => p.id === id)) loadProblem(id)
    setSummary(problem)
  }
  let stepping = false
  function navigationState() {
    for (const id of ['nextProblem', 'previousProblem', 'mobileNext']) btn(id).disabled = busy || stepping
  }
  async function step(direction: 1 | -1, writeNow = true) {
    if (busy || replacing || stepping || problem.retry || discussion()) return
    const origin = problem
    stepping = true
    navigationState()
    try {
      const target = await adjacentProblem(origin, direction)
      if (
        origin !== problem ||
        problem.retry ||
        replacing ||
        document.body.classList.contains('retry-elsewhere')
      )
        return
      if (!target) {
        toast(
          (direction > 0 ? 'Last' : 'First') + ' problem in this list. Open Problems to choose another.',
        )
        if (writeNow) focusEditor()
        return
      }
      if (overlay()) toggleChat(false)
      await loadProblem(target, false, writeNow)
    } catch (err) {
      toast(message(err))
    } finally {
      stepping = false
      navigationState()
    }
  }
  function toEditor() {
    if (overlay()) toggleChat(false)
    if (temporaryLesson) {
      temporaryLesson = false
      layout(true, false)
    }
    focusEditor()
  }
  function readPane(tab: 'solutions' | 'history') {
    if (overlay()) toggleChat(false)
    if (pane === tab && get('article').getClientRects().length) {
      void openPane('description')
      toEditor()
      return
    }
    if (get('workspace').classList.contains('focused')) {
      temporaryLesson = true
      layout(false, false)
    }
    mobile(false)
    void openPane(tab)
    get('article').focus()
  }
  // The database lock also covers requests from another tab. Hide already
  // rendered material there without discarding the tab's unsaved text.
  function protectOtherWindow() {
    ghost.reset()
    chat.pause()
    get<HTMLDialogElement>('dialog').close()
    document.body.classList.add('retry-elsewhere')
    get('retryElsewhere').replaceChildren(
      el('p', '', 'Protected exam open in another window.'),
      button('Check again', () => void recheck(), 'outline'),
    )
  }
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('practice.retry.v1') : null
  mountStudy(home, {
    flush: async () => {
      if (busy || replacing || conflict || problem.retry)
        throw Error('Finish your current check or pending edit first.')
      await flush()
      if (busy || replacing || conflict || problem.retry) throw Error('Reopen after this change.')
    },
    enter: () => {
      ghost.reset()
      chat.pause()
      channel?.postMessage('exam')
      location.reload()
    },
    practice: async (id) => {
      if (overlay()) toggleChat(false)
      await loadProblem(id)
      if (problem.id !== id) throw Error('Open the planned question to continue.')
      if (!interview && !narrow.matches) focusEditor()
    },
    current: () => problem.id,
    review: () => review('complexity'),
    ask: (prompt) => {
      toggleChat(true, true)
      chat.compose(prompt)
    },
  })
  function transfer(archive = false) {
    if (problem.retry) return
    if (busy || replacing || conflict) return toast('Finish the current run or pending edit first.')
    const owner = problem
    backups(
      owner,
      {
        flush: async () => {
          await flush()
          if (problem !== owner || problem.retry || busy || conflict)
            throw Error('Reopen study data after this change.')
        },
        visit: async (id) => {
          if (overlay()) toggleChat(false)
          await loadProblem(id)
          if (problem.id === id) transfer(true)
        },
        assisted: () => {
          if (problem === owner) {
            problem.assisted = true
            setSummary(problem)
          }
        },
        changed: () => {
          channel?.postMessage('transfer')
          location.reload()
        },
      },
      archive,
    )
  }
  btn('backups').onclick = () => transfer()
  try {
    const receipt = sessionStorage.getItem('practice.transfer')
    if (receipt) {
      sessionStorage.removeItem('practice.transfer')
      toast(receipt)
    }
  } catch {}
  function syncRetry(locked: boolean, notify = true) {
    problem.retry = locked
    document.body.classList.toggle('independent', locked)
    get('retryBadge').hidden = get('leaveRetry').hidden = !locked
    if (locked) {
      ghost.reset()
      chat.pause()
      toggleChat(false)
    }
    if (notify) channel?.postMessage(locked ? 'retry' : 'changed')
  }
  async function recheck() {
    if (replacing) return
    try {
      const { problemId } = await request<{ problemId: string | null }>('/retry')
      if (!problemId && !problem.retry) {
        if (document.body.classList.contains('retry-elsewhere')) {
          document.body.classList.remove('retry-elsewhere')
          chat.resume()
        }
        return
      }
      if (problemId === problem.id && problem.retry) return
      if (!unsaved() && !busy && !discussion() && !conflict) {
        location.reload()
        return
      }
      if (!problemId) {
        document.body.classList.remove('retry-elsewhere')
        if (problem.retry) notice(Error('This retry has ended. Save your draft, then reload Practice.'))
        return
      }
      ghost.reset()
      chat.pause()
      get<HTMLDialogElement>('dialog').close()
      document.body.classList.add('retry-elsewhere')
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) protectOtherWindow()
      /* An unavailable server cannot authorize access to new material. */
    }
  }
  if (channel)
    channel.onmessage = (event) => {
      if (event.data === 'retry') ghost.reset()
      if (event.data === 'exam') return protectOtherWindow()
      if (event.data !== 'transfer') return void recheck()
      if (!unsaved() && !busy && !discussion() && !conflict && !get<HTMLDialogElement>('dialog').open)
        location.reload()
      else toast('Study records changed in another tab. Keep a copy of unsaved edits, then reload.')
    }
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) void recheck()
  })
  async function changeRetry(action: 'start' | 'exit', id = problem.id) {
    if (busy || replacing || discussion() || conflict)
      return toast('Finish your current edit or run first.')
    replacing = true
    editorState.view.contentDOM.inert = true
    try {
      await flush()
      const path = '/problems/' + encodeURIComponent(id)
      const target = id === problem.id ? problem : await request<Problem>(path)
      chat.pause()
      const result = await request<Problem>(path + '/retry', {
        action,
        attemptId: target.attemptId,
        revision: target.draft.revision,
      })
      syncRetry(result.retry)
      // Reinitialize CodeMirror so undo and search cannot reveal the previous
      // draft. The old attempt remains in History. No chat text is deleted.
      try {
        sessionStorage.setItem('practice.problem', result.id)
        localStorage.setItem('practice.problem', result.id)
      } catch {}
      location.reload()
    } catch (e) {
      replacing = false
      editorState.view.contentDOM.inert = false
      if (!problem.retry) chat.resume()
      notice(e)
    }
  }
  function review(tab: 'next' | 'complexity' | 'saved' = 'next') {
    if (problem.retry || discussion() || busy || replacing) return
    const owner = problem
    openLearning(
      owner,
      {
        flush,
        visit: (id) => {
          if (overlay()) toggleChat(false)
          void loadProblem(id)
        },
        archive: () => transfer(true),
        startRetry: (id) => void changeRetry('start', id),
        assisted: () => {
          if (owner.attemptId === problem.attemptId) {
            problem.assisted = true
            setSummary(problem)
          }
        },
        ask: (msg) => {
          if (problem.attemptId === owner.attemptId && !problem.retry) {
            toggleChat(true, true)
            chat.compose(msg)
          }
        },
      },
      tab,
    )
  }
  get('review').onclick = () => review()
  get('leaveRetry').onclick = () => void changeRetry('exit')
  get('browse').onclick = browse
  get('standard').onclick = () => layout(false)
  get('focus').onclick = () => layout(true)
  get('read').onclick = () => {
    toggleChat(false)
    mobile(false)
  }
  get('write').onclick = () => {
    toggleChat(false)
    focusEditor()
  }
  get('nextProblem').onclick = () => step(1)
  get('previousProblem').onclick = () => step(-1)
  get('mobileNext').onclick = () => step(1, false)
  get('export').onclick = () => exportCode(editorState.snapshot().code)
  get('clean').onclick = cleanCode
  get('reset').onclick = () => loadProblem(problem.id, true)
  get('classic').onclick = () => twin(company(problem) ? 'method' : 'classic')
  get('realWorld').onclick = () => twin(company(problem) ? 'function' : 'real-world')
  get('rate').onclick = () =>
    progress({
      rating: problem.rating
        ? ({ known: 'practice', practice: 'learn', learn: null } as const)[problem.rating]
        : 'known',
    })
  get('flag').onclick = () => progress({ flagged: !problem.flagged })
  for (const id of ['description', 'solutions', 'history']) get(id).onclick = () => openPane(id)
  get('cases').onclick = () => chooseTray(true, false)
  get('results').onclick = () => chooseTray(true, true)
  get('collapse').onclick = () => {
    chooseTray(collapsed)
    if (collapsed) focusEditor()
  }
  get('run').onclick = () => execute(false)
  get('submit').onclick = () => execute(true)
  get('stop').onclick = () => controller?.abort()
  split('split', 30, 60, (n) => get('workspace').style.setProperty('--left', n + '%'))
  split('traySplit', 20, 70, (n) => get('coding').style.setProperty('--tray', n + '%'))
  document.addEventListener('keydown', (e) => {
    if (get<HTMLDialogElement>('dialog').open || e.isComposing || e.repeat || e.defaultPrevented) return
    if (e.key === 'Escape' && chatOpen() && (overlay() || get('chat').contains(e.target as Node))) {
      toggleChat(false, true)
      return
    }
    if (discussion() || get('chat').contains(e.target as Node)) return
    if (e.key === 'Escape' && !collapsed) {
      chooseTray(false)
      if (!narrow.matches || write) focusEditor()
    }
  })
  keyboard(
    {
      next: () => step(1),
      previous: () => step(-1),
      browse,
      twin: () => problem.twinId && loadProblem(problem.twinId, false, true),
      chat: () => toggleChat(!chatOpen() || !get('chat').contains(document.activeElement), true),
      editor: toEditor,
      flag: () => btn('flag').click(),
      tests: () => {
        chooseTray(collapsed)
        toEditor()
      },
      solutions: () => readPane('solutions'),
      ghost: () => {
        toEditor()
        btn('ghost').click()
      },
      history: () => readPane('history'),
      clean: cleanCode,
      reset: () => btn('reset').click(),
      run: () => execute(false),
      submit: () => execute(true),
    },
    (command) => {
      if (replacing || stepping || document.body.classList.contains('retry-elsewhere')) return false
      if (problem.retry && !['run', 'submit', 'editor', 'tests'].includes(command)) return false
      if (discussion()) return command === 'chat' || command === 'browse'
      if (command === 'tests' || command === 'editor' || command === 'chat') return true
      if (busy) return false
      if (command === 'twin') return !!problem.twinId
      if (command === 'run' || command === 'submit') return !narrow.matches || write
      return true
    },
  )
  syncRetry(problem.retry, false)
  showInterview()
  if (!discussion()) {
    setSummary(problem)
    openPane('description')
    saveStatus('saved')
    running(false)
    mobile(false)
    tray()
    if (!narrow.matches) {
      try {
        layout(localStorage.getItem('layout') === 'focus')
      } catch {}
      focusEditor()
      editorState.view.dispatch({ scrollIntoView: true })
    }
  }
  remember()
  let dock = !overlay()
  try {
    const saved = localStorage.getItem('practice.chat')
    if (saved === 'hidden') dock = false
  } catch {}
  toggleChat(dock)
  if (!discussion()) recover()
}
async function openApp() {
  await authenticate()
  const home = await request<Home>('/sessions')
  let exam = home.exam
  if (!exam && home.options) {
    const id = sessionStorage.getItem('practice.report')
    sessionStorage.removeItem('practice.report')
    if (id && home.recent.some((s) => s.id === id && s.mode !== 'today'))
      exam = await request('/sessions/' + id + '/review')
  }
  if (exam) {
    return mountExam(exam, (id) => {
      if (id) sessionStorage.setItem('practice.problem', id)
      if (typeof BroadcastChannel === 'function') {
        const channel = new BroadcastChannel('practice.retry.v1')
        channel.postMessage('changed')
        channel.close()
      }
      location.reload()
    })
  }
  start(await connect(), home)
}
openApp().catch((e) => {
  get('opening').replaceChildren(
    el('p', '', message(e)),
    button('Retry', () => location.reload(), 'outline'),
  )
})

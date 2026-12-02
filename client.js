window.__ModuleLoader__.load({
  id: 'dsh-telegram-forward',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React

    const NS = 'dsh-telegram-forward'
    const EXTRACT_MESSAGES_ROUTE = 'api/telegram-forward/extract-messages'
    const DELETE_ROUTE = 'api/telegram-forward/delete'

    /** Copy shown by the selection controls, the bar and the dialog. */
    const DICTS = {
      en: {
        'chip.label': 'Select',
        'chip.title': 'Select messages and move them into a new chat',
        'chip.count': 'Selected: {count}',
        'pick.add': 'Select',
        'pick.added': 'Selected',
        'bar.hint': 'Tick messages in this chat',
        'bar.create': 'New chat',
        'bar.delete': 'Delete',
        'bar.cancel': 'Cancel',
        'delete.title': 'Delete {count} messages?',
        'delete.body': 'DeepSeek Harness keeps an append-only log, so the chat is rebuilt without the selected messages and the current chat is moved to the archive. You can restore it from the archived list.',
        'delete.confirm': 'Delete',
        'delete.working': 'Deleting…',
        'delete.failed': 'Could not delete: {error}',
        'window.title': 'Move to a new chat',
        'window.subtitle': 'The ticked messages become the real history of the new chat. Every reply keeps its tool calls and their output.',
        'window.none': 'No messages selected',
        'window.count': 'Selected messages: {count}',
        'window.titleLabel': 'New chat title',
        'window.titlePlaceholder': 'Leave empty for a generated title',
        'window.includeTools': 'Copy tool calls and their output',
        'window.includeToolsHint': 'File contents and command output travel with the replies.',
        'window.create': 'Create chat',
        'window.creating': 'Creating…',
        'window.back': 'Back',
        'window.failed': 'Could not create the chat: {error}',
        'window.intro': 'Continuing this work: below are messages moved from another chat.',
      },
      ru: {
        'chip.label': 'Выбрать',
        'chip.title': 'Выделить сообщения и перенести их в новый чат',
        'chip.count': 'Выбрано: {count}',
        'pick.add': 'Выбрать',
        'pick.added': 'Выбрано',
        'bar.hint': 'Отметьте сообщения в чате',
        'bar.create': 'Новый чат',
        'bar.delete': 'Удалить',
        'bar.cancel': 'Отмена',
        'delete.title': 'Удалить {count} сообщений?',
        'delete.body': 'DSH хранит журнал только с добавлением, поэтому чат пересобирается без выбранных сообщений, а текущий уходит в архив. Его можно вернуть из архива.',
        'delete.confirm': 'Удалить',
        'delete.working': 'Удаляю…',
        'delete.failed': 'Не удалось удалить: {error}',
        'window.title': 'Перенести в новый чат',
        'window.subtitle': 'Отмеченные сообщения станут настоящей историей нового чата. К каждому ответу прилагаются его вызовы инструментов и их вывод.',
        'window.none': 'Сообщения не отмечены',
        'window.count': 'Отмечено сообщений: {count}',
        'window.titleLabel': 'Название нового чата',
        'window.titlePlaceholder': 'Пусто — название сгенерируется',
        'window.includeTools': 'Копировать вызовы инструментов и их вывод',
        'window.includeToolsHint': 'Содержимое файлов и вывод команд перейдут вместе с ответами.',
        'window.create': 'Создать чат',
        'window.creating': 'Создаю…',
        'window.back': 'Назад',
        'window.failed': 'Не удалось создать чат: {error}',
        'window.intro': 'Продолжаем работу: ниже — перенесённые сообщения из другого чата.',
      },
      zh: {
        'chip.label': '选择',
        'chip.title': '选中消息并移到新对话',
        'chip.count': '已选：{count}',
        'pick.add': '选择',
        'pick.added': '已选',
        'bar.hint': '在对话中勾选消息',
        'bar.create': '新对话',
        'bar.delete': '删除',
        'bar.cancel': '取消',
        'delete.title': '删除 {count} 条消息？',
        'delete.body': 'DSH 的日志只能追加，因此会重建一个不含所选消息的对话，当前对话移入归档。你可以从归档中恢复它。',
        'delete.confirm': '删除',
        'delete.working': '删除中…',
        'delete.failed': '删除失败：{error}',
        'window.title': '移到新对话',
        'window.subtitle': '勾选的消息会成为新对话的真实历史。每个回复都会带上它的工具调用及输出。',
        'window.none': '尚未选择消息',
        'window.count': '已选消息：{count}',
        'window.titleLabel': '新对话标题',
        'window.titlePlaceholder': '留空则自动生成',
        'window.includeTools': '复制工具调用及其输出',
        'window.includeToolsHint': '文件内容和命令输出会随回复一起带过去。',
        'window.create': '创建对话',
        'window.creating': '创建中…',
        'window.back': '返回',
        'window.failed': '创建对话失败：{error}',
        'window.intro': '继续这项工作：以下是来自另一个对话的消息。',
      },
    }

    /** Fill `{name}` placeholders. */
    function fill(text, params) {
      if (params === undefined) return text
      return String(text).replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
    }

    /**
     * Normalize the slot injection face.
     *
     * The renderer spreads an `inject` face FLAT into the component props, so
     * injected callbacks arrive as `props.openSession`; the `locale` registration
     * adds the translator seat as `props.t`. Older compositions may instead hand
     * the face over as a function on `props.inject`, so both shapes are accepted.
     * @param {object} props - component props.
     * @returns {{t: Function, openSession?: Function, refreshSessions?: Function}} resolved face.
     */
    function facesOf(props) {
      let face = props.inject || {}
      if (typeof face === 'function') {
        try {
          face = face() || {}
        } catch {
          face = {}
        }
      }
      const t = typeof props.t === 'function' ? props.t : face.t
      const openSession = typeof props.openSession === 'function' ? props.openSession : face.openSession
      const refreshSessions = typeof props.refreshSessions === 'function' ? props.refreshSessions : face.refreshSessions
      return { t: typeof t === 'function' ? t : key => key, openSession, refreshSessions }
    }

    /**
     * Which messages are ticked. The chip, the per-message controls and the
     * bottom bar live in three different slots, so one module-level store joins
     * them without touching the DOM.
     */
    const pickStore = (() => {
      let snapshot = Object.freeze({ mode: false, sessionId: '', keys: Object.freeze([]) })
      const listeners = new Set()
      const emit = () => { for (const listener of [...listeners]) listener() }
      const publish = (mode, keys, sessionId = snapshot.sessionId) => {
        snapshot = Object.freeze({ mode, sessionId, keys: Object.freeze([...new Set(keys)]) })
        emit()
      }
      return {
        get: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        start(sessionId) { publish(true, [], sessionId) },
        stop() { publish(false, [], '') },
        toggle(key) {
          const keys = new Set(snapshot.keys)
          if (keys.has(key)) keys.delete(key)
          else keys.add(key)
          publish(true, [...keys])
        },
      }
    })()

    /**
     * Geometry of the selectable rows currently on screen. The chat flow renders
     * one row per node and marks it with `data-chat-anchor-key`; a session-scoped
     * component (the header chip) measures those rows and publishes client-space
     * rectangles here, and the frame-wide overlay draws the Telegram-style tint
     * and circles. Keeping geometry out of `pickStore` means scrolling does not
     * re-render the bar or the header control.
     */
    const geoStore = (() => {
      let snapshot = Object.freeze({ targets: Object.freeze([]) })
      const listeners = new Set()
      const emit = () => { for (const listener of [...listeners]) listener() }
      return {
        get: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        publish(targets) {
          snapshot = Object.freeze({ targets: Object.freeze(targets) })
          emit()
        },
        clear() {
          if (snapshot.targets.length === 0) return
          snapshot = Object.freeze({ targets: Object.freeze([]) })
          emit()
        },
      }
    })()

    /** The scissors glyph. */
    function ScissorsIcon() {
      return h('svg', {
        viewBox: '0 0 24 24', width: 14, height: 14, 'aria-hidden': true,
        fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
      h('circle', { cx: 6, cy: 6, r: 2.6 }),
      h('circle', { cx: 6, cy: 18, r: 2.6 }),
      h('path', { d: 'M20 4 8.1 15.9' }),
      h('path', { d: 'M14.5 14.5 20 20' }),
      h('path', { d: 'M8.1 8.1 12 12' }),
      )
    }

    /**
     * Resolve the selection key of one chat flow row.
     *
     * The flow marks each rendered row with `data-chat-anchor-key`, and the Chat
     * snapshot resolves that key to the node the row renders, so a gesture on a
     * row maps to a durable message without guessing positions.
     * @param {Element} row - element inside a chat flow row.
     * @param {object|undefined} chat - current Chat snapshot.
     * @returns {string|null} `u:<rpcId>`, `a:<messageId>`, or null when the row
     *   is not a selectable message.
     */
    function messageKeyOfRow(row, chat) {
      if (chat === undefined || chat === null || typeof chat.nodes !== 'object' || chat.nodes === null) return null
      const anchorKey = row.dataset === undefined ? undefined : row.dataset.chatAnchorKey
      if (typeof anchorKey !== 'string' || anchorKey === '') return null
      if (typeof chat.nodes.get !== 'function') return null
      const node = chat.nodes.get(anchorKey)
      if (node === null || typeof node !== 'object') return null
      const data = node.data || {}
      if (node.kind === 'user') {
        const rpcId = data.source && data.source.rpcId
        return typeof rpcId === 'string' && rpcId !== '' ? `u:${rpcId}` : null
      }
      if (node.kind === 'assistant-step') {
        const finalNode = data.finalNode || {}
        const messageId = finalNode.messageId || data.messageId
        return typeof messageId === 'string' && messageId !== '' ? `a:${messageId}` : null
      }
      return null
    }

    /** Header control: turns message selection on and off for the open chat. */
    function SelectChip(props) {
      const faces = facesOf(props)
      const t = faces.t
      const sessionId = props.sessionId
      const state = useSyncExternalStore(pickStore.subscribe, pickStore.get)
      const chat = typeof props.useChat === 'function' ? props.useChat(snapshot => snapshot) : undefined
      const chatRef = useRef(chat)
      chatRef.current = chat
      const sessionRef = useRef(sessionId)
      sessionRef.current = sessionId

      // Switching chats ends a selection that belongs to the previous chat.
      useEffect(() => {
        if (state.mode && state.sessionId !== sessionId) pickStore.stop()
      }, [state.mode, state.sessionId, sessionId])

      // Right-click selects the message under the pointer, like a messenger:
      // it starts the selection when the mode is off and toggles otherwise.
      // A row that already shows our pill is clicked directly; a row without one
      // (a mid-turn reply) is resolved through the Chat snapshot.
      useEffect(() => {
        if (typeof sessionId !== 'string' || sessionId === '') return undefined
        const onContextMenu = event => {
          if (!(event.target instanceof Element)) return
          // Links, buttons, fields and anything with its own context menu keep
          // their own right-click behaviour; selection goes through the circle
          // or the header control there.
          if (event.target.closest('a[href], button, input, textarea, select, [contenteditable="true"], [role="button"], [role="link"], [data-context-menu-trigger]') !== null) return
          const row = event.target.closest('[data-chat-anchor-key]')
          if (row === null) return
          const pill = row.querySelector('.cs-pick')
          if (pill !== null) {
            event.preventDefault()
            event.stopPropagation()
            pill.click()
            return
          }
          const key = messageKeyOfRow(row, chatRef.current)
          if (key === null) return
          event.preventDefault()
          event.stopPropagation()
          const current = pickStore.get()
          if (!current.mode || current.sessionId !== sessionRef.current) pickStore.start(sessionRef.current)
          pickStore.toggle(key)
        }
        window.addEventListener('contextmenu', onContextMenu, true)
        return () => window.removeEventListener('contextmenu', onContextMenu, true)
      }, [sessionId])

      // While selection mode is on, measure every rendered message row so the
      // overlay can tint the selected ones and place their circles. Scroll,
      // resize and chat mutations recompute on the next animation frame.
      useEffect(() => {
        const active = state.mode && state.sessionId === sessionId
        if (!active) {
          geoStore.clear()
          return undefined
        }
        const container = document.querySelector('[data-conversation-scroll]')
        if (container === null) return undefined
        let frame
        const compute = () => {
          frame = undefined
          const chat = chatRef.current
          const bounds = container.getBoundingClientRect()
          const top = Math.max(bounds.top, 0)
          const bottom = Math.min(bounds.bottom, window.innerHeight)
          const targets = []
          for (const row of container.querySelectorAll('[data-chat-anchor-key]')) {
            if (!(row instanceof HTMLElement)) continue
            const key = messageKeyOfRow(row, chat)
            if (key === null) continue
            const rect = row.getBoundingClientRect()
            const rowTop = Math.max(rect.top, top)
            const rowBottom = Math.min(rect.bottom, bottom)
            if (rowBottom - rowTop < 10 || rect.width < 40) continue
            targets.push({
              key,
              top: rowTop,
              left: rect.left,
              width: rect.width,
              height: rowBottom - rowTop,
            })
          }
          geoStore.publish(targets)
        }
        const schedule = () => {
          if (frame === undefined) frame = window.requestAnimationFrame(compute)
        }
        schedule()
        document.addEventListener('scroll', schedule, true)
        window.addEventListener('resize', schedule)
        const mutations = new MutationObserver(schedule)
        mutations.observe(container, { childList: true, subtree: true })
        return () => {
          document.removeEventListener('scroll', schedule, true)
          window.removeEventListener('resize', schedule)
          mutations.disconnect()
          if (frame !== undefined) window.cancelAnimationFrame(frame)
          geoStore.clear()
        }
      }, [state.mode, state.sessionId, sessionId, chat])

      if (typeof sessionId !== 'string' || sessionId === '') return null
      const active = state.mode && state.sessionId === sessionId
      return h(React.Fragment, null,
        h('style', null, STYLE_TEXT),
        h('button', {
          type: 'button',
          className: 'cs-chip' + (active ? ' cs-chip-on' : ''),
          title: t('chip.title'),
          'aria-label': t('chip.title'),
          'aria-pressed': active ? 'true' : 'false',
          onClick: () => (active ? pickStore.stop() : pickStore.start(sessionId)),
        },
        h(ScissorsIcon),
        h('span', { className: 'cs-chip-text' },
          active && state.keys.length > 0 ? fill(t('chip.count'), { count: state.keys.length }) : t('chip.label'),
        ),
        ),
      )
    }

    /** Per-message toggle above one user message bubble. */
    function UserPickToggle(props) {
      const t = facesOf(props).t
      const key = props.matched && typeof props.matched.key === 'string' ? props.matched.key : null
      const state = useSyncExternalStore(pickStore.subscribe, pickStore.get)
      const geo = useSyncExternalStore(geoStore.subscribe, geoStore.get)
      if (key === null || !state.mode) return null
      // The overlay draws circles for measured rows; pills are the fallback when
      // the flow could not be measured.
      if (geo.targets.length > 0) return null
      const on = state.keys.includes(key)
      return h('div', { className: 'cs-pick-row' },
        h('button', {
          type: 'button',
          className: 'cs-pick' + (on ? ' cs-pick-on' : ''),
          'aria-pressed': on ? 'true' : 'false',
          onClick: () => pickStore.toggle(key),
        },
        h('span', { className: 'cs-pick-box', 'aria-hidden': true }, on ? '✓' : ''),
        on ? t('pick.added') : t('pick.add')),
      )
    }

    /** Per-message toggle in one finalized assistant message's action row. */
    function AssistantPickToggle(props) {
      const t = facesOf(props).t
      const messageId = props.messageId
      const state = useSyncExternalStore(pickStore.subscribe, pickStore.get)
      const geo = useSyncExternalStore(geoStore.subscribe, geoStore.get)
      if (typeof messageId !== 'string' || messageId === '' || !state.mode) return null
      if (geo.targets.length > 0) return null
      const key = `a:${messageId}`
      const on = state.keys.includes(key)
      return h('button', {
        type: 'button',
        className: 'cs-pick cs-pick-inline' + (on ? ' cs-pick-on' : ''),
        title: t('chip.title'),
        'aria-pressed': on ? 'true' : 'false',
        onClick: () => pickStore.toggle(key),
      },
      h('span', { className: 'cs-pick-box', 'aria-hidden': true }, on ? '✓' : ''),
      on ? t('pick.added') : t('pick.add'))
    }

    /** Bottom bar and the "create chat" window. */
    function PickBar(props) {
      const faces = facesOf(props)
      const t = faces.t
      const state = useSyncExternalStore(pickStore.subscribe, pickStore.get)
      const [phase, setPhase] = useState('bar')
      const [title, setTitle] = useState('')
      const [includeTools, setIncludeTools] = useState(true)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const busyRef = useRef(false)
      const panelRef = useRef(null)

      const back = useCallback(() => {
        if (busyRef.current) return
        setPhase('bar')
      }, [])

      const cancelAll = useCallback(() => {
        if (busyRef.current) return
        pickStore.stop()
      }, [])

      // Leaving selection mode closes the window.
      useEffect(() => {
        if (!state.mode) {
          setPhase('bar')
          setError('')
          setBusy(false)
          busyRef.current = false
        }
      }, [state.mode])

      // Escape leaves the window, then the selection mode itself.
      useEffect(() => {
        if (!state.mode) return undefined
        const onKeyDown = event => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          if (busyRef.current) return
          if (phase === 'window') setPhase('bar')
          else pickStore.stop()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [state.mode, phase])

      // Keep Tab inside the window while it is open.
      useEffect(() => {
        if (phase !== 'window') return undefined
        const onKeyDown = event => {
          if (event.key !== 'Tab' || panelRef.current === null) return
          const focusables = [...panelRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], select, textarea, [tabindex]:not([tabindex="-1"])')]
          if (focusables.length === 0) return
          const first = focusables[0]
          const last = focusables[focusables.length - 1]
          if (event.shiftKey) {
            if (document.activeElement === first || !panelRef.current.contains(document.activeElement)) {
              event.preventDefault()
              last.focus()
            }
          } else if (document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [phase])

      useEffect(() => {
        if (phase === 'window') panelRef.current?.focus()
      }, [phase])

      const create = async () => {
        if (busyRef.current || state.keys.length === 0) return
        busyRef.current = true
        setBusy(true)
        setError('')
        try {
          const response = await fetch(new URL(EXTRACT_MESSAGES_ROUTE, document.baseURI), {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({
              sessionId: state.sessionId,
              keys: state.keys,
              title: title.trim(),
              includeTools,
              intro: t('window.intro'),
            }),
          })
          const data = await response.json().catch(() => null)
          if (data === null || data.ok !== true) throw new Error(data && data.error ? data.error : `HTTP ${response.status}`)
          try {
            await faces.refreshSessions?.()
          } catch {
            // The session exists regardless; refreshing the list is a convenience.
          }
          pickStore.stop()
          faces.openSession?.(data.sessionId)
        } catch (failure) {
          busyRef.current = false
          setError(failure instanceof Error ? failure.message : String(failure))
          setBusy(false)
        }
      }

      const confirmDelete = async () => {
        if (busyRef.current || state.keys.length === 0) return
        busyRef.current = true
        setBusy(true)
        setError('')
        try {
          const response = await fetch(new URL(DELETE_ROUTE, document.baseURI), {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ sessionId: state.sessionId, keys: state.keys }),
          })
          const data = await response.json().catch(() => null)
          if (data === null || data.ok !== true) throw new Error(data && data.error ? data.error : `HTTP ${response.status}`)
          try {
            await faces.refreshSessions?.()
          } catch {
            // The rebuilt session exists regardless; refreshing the list is a convenience.
          }
          pickStore.stop()
          faces.openSession?.(data.sessionId)
        } catch (failure) {
          busyRef.current = false
          setError(failure instanceof Error ? failure.message : String(failure))
          setBusy(false)
        }
      }

      if (!state.mode) return null

      const count = state.keys.length
      const deleting = phase === 'delete'
      const dialogOpen = phase === 'window' || deleting
      const bar = h('div', { className: 'cs-bar', role: 'region', 'aria-label': t('chip.title') },
        h('span', { className: 'cs-bar-count' }, fill(t('chip.count'), { count })),
        count === 0 ? h('span', { className: 'cs-bar-hint' }, t('bar.hint')) : null,
        h('div', { className: 'cs-bar-actions' },
          h('button', { type: 'button', className: 'cs-link', onClick: cancelAll }, t('bar.cancel')),
          h('button', {
            type: 'button',
            className: 'cs-link cs-link-danger',
            disabled: count === 0,
            onClick: () => setPhase('delete'),
          }, t('bar.delete')),
          h('button', {
            type: 'button',
            className: 'cs-button cs-primary',
            disabled: count === 0,
            onClick: () => setPhase('window'),
          }, t('bar.create')),
        ),
      )

      if (!dialogOpen) return h(React.Fragment, null, h('style', null, STYLE_TEXT), bar)

      const dialogTitle = deleting ? fill(t('delete.title'), { count }) : t('window.title')
      return h(React.Fragment, null,
        h('style', null, STYLE_TEXT),
        h('div', {
          className: 'cs-overlay',
          role: 'presentation',
          onMouseDown: event => { if (event.target === event.currentTarget) back() },
        },
        h('div', {
          className: 'cs-panel',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': dialogTitle,
          tabIndex: -1,
          ref: panelRef,
        },
        h('div', { className: 'cs-header' },
          h('div', null,
            h('div', { className: 'cs-title' }, dialogTitle),
            h('div', { className: 'cs-subtitle' }, deleting ? t('delete.body') : t('window.subtitle')),
          ),
          h('button', {
            type: 'button', className: 'cs-close', 'aria-label': t('bar.cancel'),
            disabled: busy, onClick: back,
          }, '×'),
        ),
        h('div', { className: 'cs-body' },
          h('div', { className: 'cs-summary' }, fill(t('window.count'), { count })),
          count === 0 ? h('div', { className: 'cs-state' }, t('window.none')) : null,
        ),
        h('div', { className: 'cs-footer' },
          deleting
            ? null
            : h('div', { className: 'cs-options' },
              h('label', { className: 'cs-field' },
                h('span', { className: 'cs-label' }, t('window.titleLabel')),
                h('input', {
                  type: 'text', className: 'cs-input', value: title, maxLength: 120,
                  placeholder: t('window.titlePlaceholder'),
                  onChange: event => setTitle(event.target.value),
                }),
              ),
              h('label', { className: 'cs-toggle' },
                h('input', { type: 'checkbox', checked: includeTools, onChange: event => setIncludeTools(event.target.checked) }),
                h('span', null, t('window.includeTools')),
                h('span', { className: 'cs-hint' }, t('window.includeToolsHint')),
              ),
            ),
          error !== '' ? h('div', { className: 'cs-error', role: 'alert' }, fill(deleting ? t('delete.failed') : t('window.failed'), { error })) : null,
          h('div', { className: 'cs-actions' },
            h('button', { type: 'button', className: 'cs-button', disabled: busy, onClick: back }, t('window.back')),
            deleting
              ? h('button', {
                type: 'button',
                className: 'cs-button cs-danger',
                disabled: busy || count === 0,
                onClick: () => void confirmDelete(),
              }, busy ? t('delete.working') : t('delete.confirm'))
              : h('button', {
                type: 'button',
                className: 'cs-button cs-primary',
                disabled: busy || count === 0,
                onClick: () => void create(),
              }, busy ? t('window.creating') : t('window.create')),
          ),
        ),
        ),
      )
      )
    }

    /**
     * Frame-wide layer drawing the Telegram-style selection: a light tint over
     * every selected row and a circle at the right edge of each rendered row.
     * The layer itself is click-through; only the circles take pointer events.
     */
    function SelectionOverlay(props) {
      const t = facesOf(props).t
      const pick = useSyncExternalStore(pickStore.subscribe, pickStore.get)
      const geo = useSyncExternalStore(geoStore.subscribe, geoStore.get)
      if (!pick.mode || geo.targets.length === 0) return null
      const selected = new Set(pick.keys)
      return h('div', { className: 'cs-layer' },
        h('style', null, STYLE_TEXT),
        geo.targets.map(target => {
          const on = selected.has(target.key)
          return h('div', {
            key: target.key,
            className: 'cs-target' + (on ? ' cs-target-on' : ''),
            style: {
              top: `${target.top}px`,
              left: `${target.left}px`,
              width: `${target.width}px`,
              height: `${target.height}px`,
            },
          },
          h('button', {
            type: 'button',
            className: 'cs-circle' + (on ? ' cs-circle-on' : ''),
            'aria-pressed': on ? 'true' : 'false',
            'aria-label': on ? t('pick.added') : t('pick.add'),
            onClick: () => pickStore.toggle(target.key),
          }, on ? '✓' : ''),
          )
        }),
      )
    }

    /** Styles for the selection controls; every color is a theme token. */
    const STYLE_TEXT = `
      .cs-chip {
        display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px;
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px;
        background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary);
        font-size: 12px; line-height: 1; cursor: pointer; white-space: nowrap;
      }
      .cs-chip:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }
      .cs-chip:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .cs-chip-on {
        border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary);
        background: var(--dsw-alias-bg-layer-2);
      }
      .cs-chip-text { font-weight: 500; }
      .cs-pick-row { display: flex; justify-content: flex-end; margin: 0 0 4px; }
      .cs-pick {
        display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px;
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px;
        background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary);
        font-size: 11px; line-height: 1; cursor: pointer;
      }
      .cs-pick:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }
      .cs-pick:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .cs-pick-on {
        border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary);
        background: var(--dsw-alias-bg-layer-2);
      }
      .cs-pick-inline { height: 22px; }      .cs-pick-box {
        display: inline-flex; align-items: center; justify-content: center;
        width: 13px; height: 13px; border: 1px solid currentColor; border-radius: 3px;
        font-size: 10px; line-height: 1;
      }
      .cs-layer { position: fixed; inset: 0; z-index: 2147481500; pointer-events: none; }
      .cs-target {
        position: fixed; border-radius: 10px; pointer-events: none;
        transition: background-color 120ms ease, box-shadow 120ms ease;
      }
      .cs-target-on {
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-brand-primary) 26%, transparent);
      }
      .cs-circle {
        position: absolute; right: 6px; top: 50%; transform: translateY(-50%);
        display: inline-flex; align-items: center; justify-content: center;
        width: 22px; height: 22px; border-radius: 999px; padding: 0; cursor: pointer;
        border: 2px solid var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-bg-base); font-size: 12px; line-height: 1; pointer-events: auto;
        opacity: 0.65;
      }
      .cs-circle:hover { opacity: 1; border-color: var(--dsw-alias-brand-primary); }
      .cs-circle:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .cs-circle-on {
        border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary);
        opacity: 1;
      }
      .cs-bar {
        position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%); z-index: 2147482000;
        display: flex; align-items: center; gap: 12px; max-width: min(720px, calc(100vw - 32px));
        padding: 8px 10px 8px 16px; border-radius: 999px; pointer-events: auto;
        border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
        font-size: 12px;
      }
      .cs-bar-count { font-weight: 600; white-space: nowrap; }
      .cs-bar-hint { color: var(--dsw-alias-label-secondary); white-space: nowrap; }
      .cs-bar-actions { display: flex; align-items: center; gap: 10px; margin-left: auto; }
      .cs-overlay {
        position: fixed; inset: 0; z-index: 2147483000; display: flex; align-items: center; justify-content: center;
        padding: 24px; pointer-events: auto; background: color-mix(in srgb, #000 42%, transparent);
      }
      .cs-panel {
        display: flex; flex-direction: column; width: min(560px, 100%); max-height: min(640px, 100%);
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 14px; overflow: hidden;
        background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.35); outline: none;
      }
      .cs-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 18px 20px 12px; }
      .cs-title { font-size: 15px; font-weight: 600; }
      .cs-subtitle { margin-top: 6px; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); max-width: 460px; }
      .cs-close {
        flex: none; width: 28px; height: 28px; border: 0; border-radius: 8px; background: transparent;
        color: var(--dsw-alias-label-secondary); font-size: 18px; line-height: 1; cursor: pointer;
      }
      .cs-close:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
      .cs-close:disabled { opacity: 0.5; cursor: default; }
      .cs-body { flex: 1 1 auto; min-height: 40px; overflow: auto; padding: 0 20px 8px; }
      .cs-state { padding: 12px 0; font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .cs-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 1.5; }
      .cs-footer { flex: none; border-top: 1px solid var(--dsw-alias-border-l1); padding: 12px 20px 16px; display: flex; flex-direction: column; gap: 10px; }
      .cs-options { display: flex; flex-direction: column; gap: 8px; }
      .cs-field { display: flex; flex-direction: column; gap: 4px; }
      .cs-label { font-size: 11px; color: var(--dsw-alias-label-secondary); }
      .cs-input {
        height: 32px; padding: 0 10px; border-radius: 8px; font-size: 13px;
        border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary);
      }
      .cs-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .cs-toggle { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; align-items: center; font-size: 12px; cursor: pointer; }
      .cs-toggle input { grid-row: span 2; accent-color: var(--dsw-alias-brand-primary); }
      .cs-hint { font-size: 11px; color: var(--dsw-alias-label-secondary); }
      .cs-summary { font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .cs-actions { display: flex; justify-content: flex-end; gap: 8px; }
      .cs-button {
        height: 32px; padding: 0 14px; border-radius: 8px; font-size: 12px; cursor: pointer;
        border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-primary);
      }
      .cs-button:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2); }
      .cs-button:disabled { opacity: 0.55; cursor: default; }
      .cs-primary {
        border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary);
        color: var(--dsw-alias-bg-base); font-weight: 600;
      }
      .cs-primary:hover:not(:disabled) { filter: brightness(1.05); }
      .cs-danger {
        border-color: var(--dsw-alias-state-error-primary); background: var(--dsw-alias-state-error-primary);
        color: var(--dsw-alias-bg-base); font-weight: 600;
      }
      .cs-danger:hover:not(:disabled) { filter: brightness(1.05); }
      .cs-link-danger { color: var(--dsw-alias-state-error-primary); }
      .cs-link:disabled { opacity: 0.55; cursor: default; }
      .cs-link {
        border: 0; background: transparent; padding: 0; margin: 0; font-size: 11px; cursor: pointer;
        color: var(--dsw-alias-brand-primary); text-decoration: underline; text-underline-offset: 2px;
      }
      .cs-link:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      @media (max-width: 720px) {
        .cs-chip-text { display: none; }
        .cs-bar { bottom: 84px; }
      }
    `

    /** Register the dictionaries, the selection controls, the bar and the window. */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, DICTS), 'telegram-forward: dictionaries')
      const inject = () => ({
        openSession: sessionId => ctx.uiWorkspace.openSession(sessionId),
        refreshSessions: () => ctx.sessions.refresh(),
      })

      ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities',
        id: 'dsh-telegram-forward',
        order: 40,
        locale: NS,
        inject,
      }, SelectChip))

      // A per-message toggle above every real user prompt.
      ctx.slots.inject('conversation.chat.user.before', () => ctx.slots.register({
        name: 'conversation.chat.user.before',
        locale: NS,
        inject,
        select: owner => {
          const source = owner && owner.source
          if (!owner || owner.kind !== 'user') return null
          if (!source || source.kind !== 'user') return null
          if (typeof source.rpcId !== 'string' || source.rpcId === '') return null
          return { key: `u:${source.rpcId}` }
        },
      }, UserPickToggle))

      // A per-message toggle in every finalized assistant message's action row.
      ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
        name: 'conversation.chat.assistant-actions',
        id: 'dsh-telegram-forward-select',
        order: 60,
        locale: NS,
        inject,
      }, AssistantPickToggle))

      // The bottom bar and the create-chat window.
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'dsh-telegram-forward-bar',
        order: 90,
        locale: NS,
        inject,
      }, PickBar))

      // The tint and circles over the selected rows.
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'dsh-telegram-forward-picks',
        order: 95,
        locale: NS,
        inject,
      }, SelectionOverlay))
    }

    return {
      inject: ['slots', 'locale', 'sessions', 'uiWorkspace'],
      apply,
    }
  },
})

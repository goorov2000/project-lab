import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Copy, Send, ThumbsUp, Trash2, X } from 'lucide-react';
import { api } from '../ui/api.js';
import { Avatar, ErrorNotice, IconButton, PendingMark, colorToken } from '../ui/components.jsx';
import { PanelSubtasks, TaskActions, TaskAssignees, TaskCheckbox, TaskDueDate, TaskTitleEditor } from './cards.jsx';
import { useTasks } from './context.js';
import { formatCommentDate } from './dates.js';

function useModalPanel() {
  const [modal, setModal] = useState(() => matchMedia('(max-width: 1023px)').matches);
  useEffect(() => {
    const media = matchMedia('(max-width: 1023px)');
    const update = () => setModal(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return modal;
}

function Description({ task, editor }) {
  const { update, confirmDiscard } = useTasks();
  const { editing, setEditing, draft, setDraft } = editor;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  const triggerRef = useRef(null);

  useLayoutEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  function finish() {
    setEditing(false);
    setError('');
    requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
  }

  function cancel() {
    if (pending) return;
    if (draft !== task.description) confirmDiscard(finish);
    else finish();
  }

  async function save() {
    if (pending) return;
    if (draft === task.description) {
      finish();
      return;
    }
    setPending(true);
    setError('');
    try {
      await update(task, { description: draft });
      finish();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="task-panel-section">
      <h3>Описание</h3>
      {editing ? (
        <div className="task-description-editor" aria-busy={pending || undefined}>
          <textarea
            ref={inputRef}
            aria-label="Описание"
            value={draft}
            maxLength={16000}
            readOnly={pending}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                cancel();
              }
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                void save();
              }
            }}
          />
          {error && <ErrorNotice>{error}</ErrorNotice>}
          <div className="task-description-actions">
            <button type="button" className="secondary" disabled={pending} onClick={cancel}>Отмена</button>
            <button type="button" className="primary" disabled={pending} onClick={save}>
              <PendingMark pending={pending} />Сохранить
            </button>
          </div>
        </div>
      ) : (
        <button
          ref={triggerRef}
          className={task.description ? 'task-description-text' : 'text-action'}
          type="button"
          aria-label={task.description ? 'Редактировать описание' : undefined}
          onClick={() => {
            setDraft(task.description);
            setEditing(true);
          }}
        >
          {task.description || 'Добавить описание'}
        </button>
      )}
    </section>
  );
}

async function copyCommentText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Keep copying available if the browser blocks the async clipboard API.
  }
  const field = document.createElement('textarea');
  field.className = 'task-copy-source';
  field.value = text;
  field.readOnly = true;
  field.tabIndex = -1;
  button.parentElement.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    if (!document.execCommand('copy')) throw new Error('Буфер обмена недоступен');
  } finally {
    field.remove();
    button.focus({ preventScroll: true });
  }
}

function Comment({ comment, onChange, onRemove }) {
  const { notify } = useTasks();
  const [pending, setPending] = useState(false);

  async function copy(event) {
    try {
      await copyCommentText(comment.body, event.currentTarget);
      notify('Комментарий скопирован');
    } catch {
      notify('Не удалось скопировать комментарий', { error: true });
    }
  }

  async function change(method, body, anchor) {
    setPending(true);
    try {
      const current = await api(`/api/comments/${comment.id}`, method, body);
      if (current) onChange(comment.id, current);
      else onRemove(comment.id, anchor);
    } catch (failure) {
      if (failure.name !== 'AbortError') notify(failure.message, { error: true });
    } finally {
      setPending(false);
    }
  }

  return (
    <li className="task-comment">
      <Avatar user={{ name: comment.authorName, color: comment.authorColor }} size={28} />
      <div>
        <div className="task-comment-byline">
          <strong>{comment.authorName}</strong>
          <time dateTime={comment.createdAt}>{formatCommentDate(comment.createdAt)}</time>
        </div>
        <p>{comment.body}</p>
        <div className="task-comment-tools">
          <IconButton
            label="Нравится"
            className="task-comment-like"
            aria-pressed={comment.liked}
            aria-description={comment.likeCount ? `Отметок «Нравится»: ${comment.likeCount}` : undefined}
            aria-disabled={pending || undefined}
            onClick={() => { if (!pending) void change('PATCH', { liked: !comment.liked }); }}
          >
            <ThumbsUp size={15} aria-hidden="true" />
            {comment.likeCount > 0 && <span aria-hidden="true">{comment.likeCount}</span>}
          </IconButton>
          <IconButton label="Скопировать комментарий" onClick={copy}>
            <Copy size={15} aria-hidden="true" />
          </IconButton>
          {comment.canDelete && (
            <IconButton
              label="Удалить комментарий"
              className="task-comment-delete"
              aria-disabled={pending || undefined}
              onClick={(event) => { if (!pending) void change('DELETE', undefined, event.currentTarget); }}
            >
              <Trash2 size={15} aria-hidden="true" />
            </IconButton>
          )}
        </div>
      </div>
    </li>
  );
}

function Comments({ task, draft, setDraft }) {
  const [comments, setComments] = useState(null);
  const [readError, setReadError] = useState('');
  const [sendError, setSendError] = useState('');
  const [pending, setPending] = useState(false);
  const [loadingVisible, setLoadingVisible] = useState(false);
  const [requestNumber, setRequestNumber] = useState(0);
  const textarea = useRef(null);
  const commentWrites = useRef(new Map());
  const errorId = useId();
  const endpoint = `/api/tasks/${task.id}/comments`;

  useEffect(() => {
    const controller = new AbortController();
    const writes = new Map();
    commentWrites.current = writes;
    const timer = setTimeout(() => setLoadingVisible(true), 180);
    api(endpoint, 'GET', undefined, { signal: controller.signal }).then((incoming) => {
      const byId = new Map(incoming.map((comment) => [comment.id, comment]));
      for (const [id, current] of writes) {
        if (current) byId.set(id, current);
        else byId.delete(id);
      }
      setComments([...byId.values()].sort((first, second) => first.id - second.id));
    }).catch((failure) => {
      if (failure.name !== 'AbortError') setReadError(failure.message);
    }).finally(() => {
      clearTimeout(timer);
      if (!controller.signal.aborted) setLoadingVisible(false);
    });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [endpoint, requestNumber]);

  function recordComment(id, current) {
    commentWrites.current.set(id, current);
    setComments((old) => {
      const comments = old ?? [];
      if (!current) return comments.filter((comment) => comment.id !== id);
      if (!comments.some((comment) => comment.id === id)) return [...comments, current];
      return comments.map((comment) => comment.id === id ? current : comment);
    });
  }

  function removeComment(id, anchor) {
    if (document.activeElement === anchor) textarea.current?.focus({ preventScroll: true });
    recordComment(id, null);
  }

  async function send() {
    const body = draft.trim();
    if (!body || pending) return;
    setPending(true);
    setSendError('');
    try {
      const comment = await api(endpoint, 'POST', { body });
      if (!commentWrites.current.has(comment.id)) recordComment(comment.id, comment);
      setDraft('');
      if (document.activeElement === document.body) textarea.current?.focus({ preventScroll: true });
    } catch (failure) {
      setSendError(failure.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="task-panel-section">
      <h3>Комментарии</h3>
      {loadingVisible && <div className="task-comments-loading" role="status">Загрузка…</div>}
      {readError && (
        <ErrorNotice onRetry={() => {
          setReadError('');
          setRequestNumber((number) => number + 1);
        }}>
          Не удалось загрузить комментарии. {readError}
        </ErrorNotice>
      )}
      {comments?.length === 0 && !readError && <p className="task-comments-empty">Комментариев пока нет</p>}
      {comments?.length > 0 && (
        <ol className="task-comments">
          {comments.map((comment) => (
            <Comment key={comment.id} comment={comment} onChange={recordComment} onRemove={removeComment} />
          ))}
        </ol>
      )}
      <form className="task-comment-form" aria-busy={pending || undefined} onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}>
        <textarea
          ref={textarea}
          aria-label="Комментарий"
          placeholder="Написать комментарий…"
          value={draft}
          maxLength={10000}
          readOnly={pending}
          aria-invalid={Boolean(sendError) || undefined}
          aria-describedby={sendError ? errorId : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div className="task-comment-actions">
          <IconButton
            label="Отправить комментарий"
            type="submit"
            disabled={!draft.trim() || pending}
          >
            {pending ? <PendingMark pending /> : <Send size={20} aria-hidden="true" />}
          </IconButton>
        </div>
        {sendError && <div id={errorId}><ErrorNotice>{sendError}</ErrorNotice></div>}
      </form>
    </section>
  );
}

function PanelContent({ task, headingRef, headingId, modal, editor, comment, setComment }) {
  const workspace = useTasks();
  const { board, closeTask, tree, rename, beginRename } = workspace;
  const column = board.columns.find(({ id }) => id === task.columnId);
  const parent = tree.byId.get(task.parentId);
  const renaming = rename?.id === task.id && rename.surface === 'panel-heading';

  return (
    <>
      <div className="task-panel-bar">
        {modal && (
          <IconButton className="task-panel-back" label="К доске" onClick={closeTask}>
            <ArrowLeft size={20} aria-hidden="true" />
          </IconButton>
        )}
        <div className="task-panel-column">
          {column && (
            <>
              <span className="task-panel-dot" style={{ backgroundColor: `var(--dot-${colorToken(column.color)})` }} aria-hidden="true" />
              <span>{column.title}</span>
            </>
          )}
        </div>
        <TaskActions task={task} surface="panel-heading" />
        <IconButton className="task-panel-close" label="Закрыть задачу" onClick={closeTask}>
          <X size={20} aria-hidden="true" />
        </IconButton>
      </div>
      <div className="task-panel-content">
        {parent && (
          <div className="task-panel-parent">
            <span>Родительская задача</span>
            <button type="button" className="text-action" onClick={(event) => workspace.open(parent, event.currentTarget)}>
              {parent.title}
            </button>
          </div>
        )}
        <div className="task-panel-title">
          <TaskCheckbox task={task} />
          <h2
            id={headingId}
            ref={headingRef}
            tabIndex={-1}
            data-task-panel-heading=""
            data-completed={task.completed || undefined}
          >
            {renaming ? (
              <TaskTitleEditor task={task} surface="panel-heading" />
            ) : (
              <button
                type="button"
                data-task-title={task.id}
                data-task-surface="panel-heading"
                onClick={() => beginRename(task, 'panel-heading')}
              >
                {task.title}
              </button>
            )}
          </h2>
        </div>
        <dl className="task-panel-properties">
          <div><dt>Срок</dt><dd><TaskDueDate task={task} surface="panel-heading" /></dd></div>
          <div><dt>Исполнители</dt><dd><TaskAssignees task={task} surface="panel-heading" /></dd></div>
        </dl>
        <Description task={task} editor={editor} />
        <section className="task-panel-section">
          <h3>Подзадачи</h3>
          <PanelSubtasks task={task} />
        </section>
        <Comments task={task} draft={comment} setDraft={setComment} />
      </div>
    </>
  );
}

export function TaskPanel() {
  const { selected } = useTasks();
  if (!selected) return null;
  return <PanelSession key={selected.id} task={selected} />;
}

function PanelSession({ task }) {
  const { closeTask, overlay, discardPanelDraft } = useTasks();
  const headingId = useId();
  const heading = useRef(null);
  const dialog = useRef(null);
  const backdrop = useRef(false);
  const modal = useModalPanel();
  const [editing, setEditing] = useState(false);
  const [description, setDescription] = useState(task.description);
  const [comment, setComment] = useState('');
  const taskId = task.id;
  const dirty = Boolean((editing && description !== task.description) || comment.trim());

  useLayoutEffect(() => {
    if (!dirty) return;
    discardPanelDraft.current = () => {
      setEditing(false);
      setDescription(task.description);
      setComment('');
    };
    function beforeUnload(event) {
      event.preventDefault();
    }
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      discardPanelDraft.current = null;
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [dirty, discardPanelDraft, task.description]);

  useLayoutEffect(() => {
    const node = dialog.current;
    if (modal && node && !node.open) node.showModal();
    return () => {
      if (node?.open) node.close();
    };
  }, [modal]);

  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    dialog.current?.scrollTo(0, 0);
    if (!modal) {
      const selectedRow = document.querySelector(`[data-task-title="${taskId}"][data-task-surface="board"]`);
      selectedRow?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [modal, taskId]);

  const content = (
    <PanelContent
      task={task}
      headingRef={heading}
      headingId={headingId}
      modal={modal}
      editor={{ editing, setEditing, draft: description, setDraft: setDescription }}
      comment={comment}
      setComment={setComment}
    />
  );
  if (modal) {
    return createPortal(
      <dialog
        className="task-panel task-panel-dialog"
        aria-labelledby={headingId}
        ref={dialog}
        onCancel={(event) => {
          event.preventDefault();
          event.stopPropagation();
          closeTask();
        }}
        onPointerDown={(event) => { backdrop.current = event.target === event.currentTarget; }}
        onClick={(event) => {
          if (!backdrop.current || event.target !== event.currentTarget) return;
          const box = event.currentTarget.getBoundingClientRect();
          if (event.clientX > box.right || event.clientX < box.left) closeTask();
        }}
      >
        {content}
      </dialog>,
      document.body,
    );
  }
  return (
    <aside
      className="task-panel"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !overlay && !event.defaultPrevented) {
          event.preventDefault();
          closeTask();
        }
      }}
    >
      {content}
    </aside>
  );
}

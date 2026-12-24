import { useEffect, useId, useRef, useState } from 'react';
import type { Bridge } from '../../bridge';
import { BACK, useBackLayer } from '../../lib/backStack';
import {
  CLIP_NAME_MAX,
  CLIP_SOURCES_TEXT as T,
  MAX_CLIP_SOURCES,
  clipSourceLine,
  clipSourceName,
  clipSourceUrl,
  clipSuggestions,
} from '../../lib/clipSources';
import type { ClipSourceCheck, ClipSourcePref, ClipSourceStatus, Settings } from '../../types';
import { Box } from './parts';

/** How often the rows ask the shell how the reads went, while they are on screen. */
const STATUS_EVERY_MS = 3_000;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Statuses by source id. Asked again when the list changes. */
function useClipStatuses(bridge: Bridge, sources: ClipSourcePref[]): Map<string, ClipSourceStatus> {
  const [rows, setRows] = useState<ClipSourceStatus[]>([]);
  useEffect(() => {
    let live = true;
    const load = () =>
      void bridge
        .getClipSources()
        .then((next) => {
          if (live) setRows(next);
        })
        .catch(() => undefined);
    load();
    const id = window.setInterval(load, STATUS_EVERY_MS);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [bridge, sources]);
  return new Map(rows.map((r) => [r.id, r]));
}

/** A looked-up address that has an id but could not be read: the user may keep it all the same. */
interface Doubt {
  id: string;
  title: string;
  why: string;
}

/**
 * Look an address up. Gives the source to save, or says what is wrong. `own` is the id being
 * edited, which may of course stay in the list.
 */
async function lookUp(
  bridge: Bridge,
  text: string,
  sources: readonly ClipSourcePref[],
  own?: string,
): Promise<{ found: ClipSourceCheck & { id: string } } | { error: string } | { doubt: Doubt }> {
  let check: ClipSourceCheck;
  try {
    check = await bridge.checkClipSource(text);
  } catch (e) {
    return { error: errText(e) };
  }
  const { id, title, problem } = check;
  if (id == null) return { error: problem ?? 'That link couldn’t be read.' };
  const twin = sources.find((s) => s.id === id && s.id !== own);
  if (twin) return { error: `${clipSourceName(twin)} is already in your list.` };
  if (problem) return { doubt: { id, title, why: problem } };
  return { found: { ...check, id } };
}

function ClipSourceEdit({
  bridge,
  source,
  name,
  sources,
  onSave,
  onClose,
}: {
  bridge: Bridge;
  source: ClipSourcePref;
  name: string;
  sources: readonly ClipSourcePref[];
  onSave: (next: Pick<ClipSourcePref, 'id' | 'label'>) => void;
  onClose: () => void;
}) {
  const first = clipSourceUrl(source.id);
  // As it was when the form opened: a read can bring the channel's own title meanwhile.
  const [shown] = useState(name);
  const [label, setLabel] = useState(name);
  const [link, setLink] = useState(first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doubt, setDoubt] = useState<Doubt | null>(null);
  const errId = useId();
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  // Esc, a controller's B and Android's back close this form, not Settings.
  useBackLayer(true, onClose, BACK.sourceView);

  // A name left as it was stays with the old address; a new address brings its own.
  const finish = (id: string, title: string) => {
    const kept = id === source.id ? source.label : title;
    onSave({ id, label: (label === shown ? kept : label).trim().slice(0, CLIP_NAME_MAX) });
  };
  const save = async () => {
    if (busy) return;
    const text = link.trim();
    if (text === first || text === source.id) {
      finish(source.id, '');
      return;
    }
    setBusy(true);
    setError(null);
    setDoubt(null);
    const got = await lookUp(bridge, text, sources, source.id);
    if (!open.current) return;
    setBusy(false);
    if ('error' in got) setError(got.error);
    else if ('doubt' in got) setDoubt(got.doubt);
    else finish(got.found.id, got.found.title);
  };

  const problem = error ?? doubt?.why;
  return (
    <form
      className="clip-src-edit"
      aria-label={`Edit ${name}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label>
        Name
        <input
          className="inp"
          type="text"
          maxLength={CLIP_NAME_MAX}
          value={label}
          autoFocus
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <label>
        Link
        <input
          className="inp"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={link}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? errId : undefined}
          onChange={(e) => {
            setLink(e.target.value);
            setError(null);
            setDoubt(null);
          }}
        />
      </label>
      {problem ? (
        <p className="err" id={errId} role="alert">
          {problem}
        </p>
      ) : null}
      <div className="clip-src-acts">
        <button type="submit" className="fbtn sm pri" aria-disabled={busy || undefined}>
          {busy ? T.checking : 'Save'}
        </button>
        {doubt ? (
          <button type="button" className="fbtn sm" onClick={() => finish(doubt.id, doubt.title)}>
            {T.saveAnyway}
          </button>
        ) : null}
        <button type="button" className="fbtn sm" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * Settings › News & clips › Clip channels, on the desktop and the phone: every channel and
 * playlist with its switch, Edit and Remove, a field to add one, and one-press suggestions.
 */
export function ClipSources({
  bridge,
  settings,
  onChange,
  onError,
}: {
  bridge: Bridge;
  settings: Settings;
  onChange: (s: Settings) => void;
  /** Settings' own error line; null clears it. */
  onError: (text: string | null) => void;
}) {
  const sources = settings.clipSources;
  const statuses = useClipStatuses(bridge, sources);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doubt, setDoubt] = useState<Doubt | null>(null);
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const errId = useId();
  const listId = useId();
  const suggestedId = useId();

  // One change at a time, each made to the list as the last save left it, so two quick presses
  // don't undo each other.
  const saved = useRef(sources);
  saved.current = sources;
  const queue = useRef(Promise.resolve());
  const save = (edit: (list: ClipSourcePref[]) => ClipSourcePref[]) => {
    queue.current = queue.current.then(async () => {
      onError(null);
      try {
        const next = await bridge.saveSettings({ clipSources: edit(saved.current) });
        saved.current = next.clipSources;
        onChange(next);
      } catch (e) {
        onError(errText(e));
      }
    });
  };

  const add = (id: string, label: string) => {
    if (saved.current.length >= MAX_CLIP_SOURCES) {
      setError(T.full);
      return false;
    }
    save((list) =>
      list.some((s) => s.id === id)
        ? list
        : [...list, { id, label: label.trim().slice(0, CLIP_NAME_MAX), enabled: true }],
    );
    setError(null);
    setDoubt(null);
    setNotice(`${label || id} added`);
    return true;
  };
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setDoubt(null);
    setNotice('');
    const got = await lookUp(bridge, text.trim(), saved.current);
    setBusy(false);
    if ('error' in got) setError(got.error);
    else if ('doubt' in got) setDoubt(got.doubt);
    // Something typed during the lookup stays.
    else if (add(got.found.id, got.found.title)) setText((t) => (t === text ? '' : t));
  };

  /** The control that was pressed is about to leave, so focus goes to `next` first. */
  const focusOr = (next: Element | null | undefined) =>
    (next instanceof HTMLElement ? next : field.current)?.focus();
  const rowOf = (id: string) => root.current?.querySelector(`[data-clip-source="${CSS.escape(id)}"]`);
  // A source with a new address is a new row, so its Edit button gets the focus when it is there.
  const goTo = useRef<string | null>(null);
  useEffect(() => {
    const edit = goTo.current && rowOf(goTo.current)?.querySelector('[data-edit]');
    if (!edit) return;
    goTo.current = null;
    focusOr(edit);
  }, [sources]);
  const closeEdit = (id: string) => {
    setEditing(null);
    // The Edit button stays in place while the form is open.
    focusOr(rowOf(id)?.querySelector('[data-edit]'));
  };
  const remove = (source: ClipSourcePref) => {
    const row = rowOf(source.id);
    const near = row?.nextElementSibling ?? row?.previousElementSibling;
    // Not the next Remove: a second press must not take that one too.
    focusOr(near?.querySelector('[data-edit]') ?? root.current?.querySelector('.chips button'));
    if (editing === source.id) setEditing(null);
    setNotice(`${clipSourceName(source, statuses.get(source.id))} removed`);
    save((list) => list.filter((s) => s.id !== source.id));
  };

  const on = sources.filter((s) => s.enabled).length;
  const suggestions = clipSuggestions(settings.clipPresets, sources);
  const problem = error ?? doubt?.why;
  return (
    <Box span title={T.title} aside={`${on} on`}>
      <div className="clip-src" ref={root}>
        <p className="sr-only" aria-live="polite">
          {notice}
        </p>
        <p id={listId}>{T.intro}</p>
        {settings.dataAdapter === 'demo' ? <p className="note-in">{T.demo}</p> : null}
        {sources.length === 0 ? <p className="hint">{T.none}</p> : null}
        <ul className="list" role="list" aria-label={T.title} aria-describedby={listId}>
          {sources.map((s) => {
            const status = statuses.get(s.id);
            const name = clipSourceName(s, status);
            return (
              <li
                key={s.id}
                data-clip-source={s.id}
                data-state={s.enabled ? (status?.state ?? 'new') : 'paused'}
              >
                <span className="clip-src-name">
                  <b>{name}</b>
                  <small>{clipSourceLine(s, status)}</small>
                </span>
                <button
                  type="button"
                  role="switch"
                  className="src-sw"
                  aria-checked={s.enabled}
                  aria-label={name}
                  onClick={() =>
                    save((list) => list.map((x) => (x.id === s.id ? { ...x, enabled: !s.enabled } : x)))
                  }
                />
                <span className="clip-src-btns">
                  <button
                    type="button"
                    className="fbtn sm"
                    data-edit=""
                    aria-expanded={editing === s.id}
                    aria-label={`Edit ${name}`}
                    onClick={() => setEditing(editing === s.id ? null : s.id)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="rm-btn"
                    aria-label={`Remove ${name}`}
                    onClick={() => remove(s)}
                  >
                    Remove
                  </button>
                </span>
                {editing === s.id ? (
                  <ClipSourceEdit
                    bridge={bridge}
                    source={s}
                    name={name}
                    sources={sources}
                    onClose={() => closeEdit(s.id)}
                    onSave={(next) => {
                      closeEdit(s.id);
                      if (next.id !== s.id) goTo.current = next.id;
                      setNotice(`${next.label || name} saved`);
                      save((list) => list.map((x) => (x.id === s.id ? { ...x, ...next } : x)));
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
        <form
          className="inrow"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input
            ref={field}
            className="inp"
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            aria-label={T.field}
            placeholder={T.placeholder}
            value={text}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? errId : undefined}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
              setDoubt(null);
            }}
          />
          <button type="submit" className="fbtn sm pri" disabled={!text.trim()}>
            {busy ? T.checking : T.add}
          </button>
        </form>
        {problem ? (
          <div className="clip-src-bad" id={errId} role="alert">
            <p className="err">{problem}</p>
            {doubt ? (
              <button
                type="button"
                className="fbtn sm"
                onClick={() => {
                  focusOr(field.current);
                  if (add(doubt.id, doubt.title)) setText('');
                }}
              >
                {T.anyway}
              </button>
            ) : null}
          </div>
        ) : null}
        <p className="hint">{T.hint}</p>
        {suggestions.length > 0 ? (
          <div className="clip-src-more">
            <span className="lbl" id={suggestedId}>
              {T.suggested}
            </span>
            <div className="chips" role="group" aria-labelledby={suggestedId}>
              {suggestions.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-label={`Add ${p.label}`}
                  onClick={(e) => {
                    const chip = e.currentTarget;
                    if (add(p.id, p.label)) focusOr(chip.nextElementSibling ?? chip.previousElementSibling);
                  }}
                >
                  <span aria-hidden="true">+ </span>
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </Box>
  );
}

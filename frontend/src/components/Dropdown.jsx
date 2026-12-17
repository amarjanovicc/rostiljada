import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * Padajući izbornik u stilu teme, po uzorku "select-only combobox" (WAI-ARIA APG):
 * fokus ostaje na gumbu, a aktivna opcija se javlja preko aria-activedescendant.
 *
 * Tipke: strelice, Home/End, Enter/razmak (odabir), Escape (zatvori), slova (skok na opciju).
 * options: [{ value, label, hint?, disabled? }]
 */
export default function Dropdown({ label, placeholder, options, value, onChange }) {
  const uid = useId();
  const labelId = `${uid}-label`;
  const listId = `${uid}-list`;
  const optionId = (i) => `${uid}-opt-${i}`;

  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const typed = useRef({ text: '', at: 0 });

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = options[selectedIndex];

  const firstEnabled = (from, dir) => {
    for (let i = from; i >= 0 && i < options.length; i += dir) {
      if (!options[i].disabled) return i;
    }
    return -1;
  };

  const openList = (preferLast = false) => {
    let start = selectedIndex >= 0 && !options[selectedIndex].disabled ? selectedIndex : -1;
    if (start < 0) start = preferLast ? firstEnabled(options.length - 1, -1) : firstEnabled(0, 1);
    setActive(start);
    setOpen(true);
  };

  const choose = (i) => {
    const option = options[i];
    if (!option || option.disabled) return;
    onChange(option.value);
    setOpen(false);
  };

  // Zatvaranje dodirom ili klikom izvan izbornika (iOS ne šalje `blur` s gumba).
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  // Aktivna opcija mora biti vidljiva i kad se lista pomiče.
  useEffect(() => {
    if (!open || active < 0) return;
    listRef.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active]);

  const move = (dir) => {
    const next = firstEnabled(active + dir, dir);
    if (next >= 0) setActive(next);
  };

  const typeahead = (char) => {
    const now = Date.now();
    const text = now - typed.current.at < 700 ? typed.current.text + char : char;
    typed.current = { text, at: now };
    const needle = text.toLocaleLowerCase('hr');
    const start = text.length === 1 ? active + 1 : Math.max(active, 0);
    for (let n = 0; n < options.length; n += 1) {
      const i = (start + n) % options.length;
      if (!options[i].disabled && options[i].label.toLocaleLowerCase('hr').startsWith(needle)) {
        setActive(i);
        return;
      }
    }
  };

  const onKeyDown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const { key } = e;

    if (!open) {
      if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ' || key === 'Home' || key === 'End') {
        e.preventDefault();
        openList(key === 'ArrowUp' || key === 'End');
      }
      return;
    }

    if (key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (key === 'Home') {
      e.preventDefault();
      setActive(firstEnabled(0, 1));
    } else if (key === 'End') {
      e.preventDefault();
      setActive(firstEnabled(options.length - 1, -1));
    } else if (key === 'Enter' || key === ' ') {
      e.preventDefault();
      choose(active);
    } else if (key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (key === 'Tab') {
      setOpen(false);
    } else if (key.length === 1) {
      e.preventDefault();
      typeahead(key);
    }
  };

  return (
    <div ref={rootRef} className="relative w-full">
      <span id={labelId} className="mb-2 block text-lg font-semibold">
        {label}
      </span>

      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={labelId}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        onClick={() => {
          buttonRef.current?.focus();
          if (open) setOpen(false);
          else openList();
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        className="t-btn w-full justify-between px-5 py-3.5 text-left text-base"
      >
        <span className="min-w-0 break-words">{selected ? selected.label : placeholder}</span>
        <ChevronDown
          aria-hidden="true"
          className={`h-5 w-5 shrink-0 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        aria-labelledby={labelId}
        hidden={!open}
        // Fokus ostaje na gumbu, inače bi `blur` zatvorio listu prije odabira.
        onMouseDown={(e) => e.preventDefault()}
        className="absolute z-10 mt-1.5 max-h-72 w-full list-none overflow-y-auto rounded-xl border-2 border-t-btn-border bg-t-card p-1 shadow-lg"
      >
        {options.length === 0 && (
          <li role="option" aria-selected="false" aria-disabled="true" className="px-4 py-3">
            Nema dostupnih opcija
          </li>
        )}
        {options.map((option, i) => (
          <li
            key={option.value}
            id={optionId(i)}
            role="option"
            aria-selected={option.value === value}
            aria-disabled={option.disabled || undefined}
            data-active={i === active}
            onMouseEnter={() => !option.disabled && setActive(i)}
            onClick={() => choose(i)}
            className={`t-option flex min-h-11 items-center justify-between gap-3 rounded-lg px-4 py-2.5 select-none ${
              option.disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
            }`}
          >
            <span className="min-w-0 break-words">{option.label}</span>
            {option.hint && <span className="shrink-0 text-sm font-semibold">{option.hint}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

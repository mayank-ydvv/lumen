import { Check, ChevronDown } from 'lucide-react';
import { Select as RSelect, Slider as RSlider, Switch as RSwitch, ToggleGroup } from 'radix-ui';
import type { ReactNode } from 'react';

/** One setting: label and hint on the left, its control on the right. */
export function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-line py-3 last:border-b-0">
      <div className="min-w-0">
        <div className="text-fg">{label}</div>
        {hint && <div className="mt-0.5 text-fg-faint">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <h3 className="mb-1 text-[11px] font-semibold tracking-wider text-fg-faint uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

const focusRing =
  'outline-none focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:ring-offset-0';

export function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <RSwitch.Root
      aria-label={label}
      checked={checked}
      onCheckedChange={onChange}
      className={`relative h-5 w-9 rounded-full bg-line-strong transition-colors duration-150 data-[state=checked]:bg-accent ${focusRing}`}
    >
      <RSwitch.Thumb className="block size-4 translate-x-0.5 rounded-full bg-fg shadow transition-transform duration-150 ease-snappy data-[state=checked]:translate-x-[18px] data-[state=checked]:bg-canvas" />
    </RSwitch.Root>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      aria-label={label}
      value={value}
      onValueChange={(v) => {
        const picked = options.find((o) => o.value === v);
        if (picked) onChange(picked.value); // empty when re-clicking the active item
      }}
      className="flex rounded-control bg-chrome p-0.5"
    >
      {options.map((o) => (
        <ToggleGroup.Item
          key={o.value}
          value={o.value}
          className={`rounded-[5px] px-3 py-1 text-fg-muted transition-colors duration-150 hover:text-fg data-[state=on]:bg-hover data-[state=on]:text-fg ${focusRing}`}
        >
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <RSlider.Root
        aria-label={label}
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([v]) => {
          if (v !== undefined) onChange(v);
        }}
        className="relative flex h-5 w-40 touch-none items-center select-none"
      >
        <RSlider.Track className="relative h-1 grow rounded-full bg-line-strong">
          <RSlider.Range className="absolute h-full rounded-full bg-accent" />
        </RSlider.Track>
        <RSlider.Thumb
          className={`block size-3.5 rounded-full bg-fg shadow transition-transform duration-100 hover:scale-110 ${focusRing}`}
        />
      </RSlider.Root>
      <span className="w-16 text-right font-mono whitespace-nowrap text-fg-muted tabular-nums">
        {format(value)}
      </span>
    </div>
  );
}

export function Select({
  label,
  value,
  options,
  onChange,
  width = 'w-48',
  fontPreview = false,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  width?: string;
  /** Render each option in the font it names. */
  fontPreview?: boolean;
}) {
  return (
    <RSelect.Root value={value} onValueChange={onChange}>
      <RSelect.Trigger
        aria-label={label}
        className={`flex ${width} items-center justify-between gap-2 rounded-control border border-line bg-chrome px-2.5 py-1.5 text-fg transition-colors hover:border-line-strong ${focusRing}`}
      >
        <span className="truncate">
          <RSelect.Value />
        </span>
        <ChevronDown size={14} className="shrink-0 text-fg-faint" aria-hidden />
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content
          position="popper"
          sideOffset={4}
          className="z-50 max-h-72 min-w-(--radix-select-trigger-width) overflow-hidden rounded-tab border border-line-strong bg-raised p-1 shadow-xl"
        >
          <RSelect.Viewport>
            {options.map((o) => (
              <RSelect.Item
                key={o.value}
                value={o.value}
                className="relative flex cursor-default items-center rounded-[5px] py-1.5 pr-2 pl-7 text-fg outline-none select-none data-highlighted:bg-hover"
                style={
                  fontPreview && o.value ? { fontFamily: `"${o.value}", monospace` } : undefined
                }
              >
                <RSelect.ItemIndicator className="absolute left-2">
                  <Check size={13} className="text-accent" aria-hidden />
                </RSelect.ItemIndicator>
                <RSelect.ItemText>{o.label}</RSelect.ItemText>
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  );
}

export function TextField({
  label,
  value,
  placeholder,
  onChange,
  mono = false,
  width = 'w-64',
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  mono?: boolean;
  width?: string;
}) {
  return (
    <input
      aria-label={label}
      value={value}
      placeholder={placeholder}
      spellCheck={false}
      autoComplete="off"
      onChange={(e) => {
        onChange(e.target.value);
      }}
      className={`${width} rounded-control border border-line bg-chrome px-2.5 py-1.5 text-fg select-text placeholder:text-fg-faint hover:border-line-strong ${mono ? 'font-mono text-[12px]' : ''} ${focusRing}`}
    />
  );
}

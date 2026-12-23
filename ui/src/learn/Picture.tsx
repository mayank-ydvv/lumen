import {
  ArrowRight,
  CornerDownRight,
  FileText,
  Folder,
  Globe,
  Image,
  Music,
  PencilLine,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';

const PICTURES: Record<string, { about: string; Body: () => ReactNode }> = {
  files: {
    about: 'Three files: the photo beach.jpg, the letter letter.txt and the song song.mp3.',
    Body: () => (
      <div className="flex justify-around">
        <Kept Icon={Image} name="beach.jpg" />
        <Kept Icon={FileText} name="letter.txt" />
        <Kept Icon={Music} name="song.mp3" />
      </div>
    ),
  },
  folders: {
    about:
      'The folder photos holds the folder holiday, which holds beach.jpg. The folder music holds song.mp3.',
    Body: () => (
      <div className="flex flex-col gap-1.5 pl-3">
        <Row Icon={Folder} name="photos" depth={0} />
        <Row Icon={Folder} name="holiday" depth={1} />
        <Row Icon={Image} name="beach.jpg" depth={2} />
        <Row Icon={Folder} name="music" depth={0} />
        <Row Icon={Music} name="song.mp3" depth={1} />
      </div>
    ),
  },
  programs: {
    about: 'A photo viewer shows beach.jpg, a writing program opens letter.txt.',
    Body: () => (
      <div className="grid grid-cols-[auto_auto_1fr] items-center gap-x-3 gap-y-2.5">
        <Name Icon={Image} name="beach.jpg" />
        <ArrowRight size={14} className="text-fg-faint" />
        <Tag>Photo viewer</Tag>
        <Name Icon={FileText} name="letter.txt" />
        <ArrowRight size={14} className="text-fg-faint" />
        <Tag>Writing program</Tag>
      </div>
    ),
  },
  page: {
    about: 'A browser turns the text in the file me.html into a page with a heading and a picture.',
    Body: () => (
      <div className="flex items-center justify-between gap-2">
        <Kept Icon={FileText} name="me.html" />
        <ArrowRight size={14} className="shrink-0 text-fg-faint" />
        <Window label="Browser" Icon={Globe}>
          <div className="text-[13px] font-semibold text-fg">Hello, I’m Sam</div>
          <div className="mt-1.5 flex gap-2">
            <div className="size-7 rounded-[4px] bg-accent-soft" />
            <div className="flex flex-1 flex-col justify-center gap-1.5">
              <div className="h-1 rounded-full bg-line-strong" />
              <div className="h-1 w-2/3 rounded-full bg-line-strong" />
            </div>
          </div>
        </Window>
      </div>
    ),
  },
  terminal: {
    about: 'In a terminal you type a line, and the answer appears below it.',
    Body: () => (
      <Window label="Terminal" Icon={PencilLine}>
        <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12px]">
          <span className="rounded-[4px] border border-accent px-1.5 font-mono text-fg">date</span>
          <span className="text-accent">you type this</span>
          <span className="px-1.5 font-mono">Fri 1 May</span>
          <span className="text-fg-faint">it answers</span>
        </div>
      </Window>
    ),
  },
  turns: {
    about: 'You ask, Claude suggests, you decide.',
    Body: () => (
      <ol className="flex flex-col gap-2">
        <Turn number={1} who="You" does="ask for something" />
        <Turn number={2} who="Claude" does="suggests a change" />
        <Turn number={3} who="You" does="say yes or no" />
      </ol>
    ),
  },
};

/** The drawing called `name`, in the theme's colours. */
export function Picture({ name }: { name: string }) {
  const picture = PICTURES[name];
  if (!picture) return null;
  return (
    <div
      role="img"
      aria-label={picture.about}
      className="mt-3 rounded-control bg-chrome px-3 py-3.5 text-fg-muted"
    >
      <picture.Body />
    </div>
  );
}

function Kept({ Icon, name }: { Icon: LucideIcon; name: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <Icon size={26} strokeWidth={1.5} className="text-accent" />
      <span className="font-mono text-[11.5px]">{name}</span>
    </div>
  );
}

function Name({ Icon, name }: { Icon: LucideIcon; name: string }) {
  return (
    <span className="flex items-center gap-2 font-mono text-[12px]">
      <Icon size={15} className="text-accent" /> {name}
    </span>
  );
}

function Row({ Icon, name, depth }: { Icon: LucideIcon; name: string; depth: number }) {
  return (
    <span className="flex items-center gap-1.5" style={{ paddingLeft: depth * 20 }}>
      {depth > 0 && <CornerDownRight size={12} className="text-fg-faint" />}
      <Name Icon={Icon} name={name} />
    </span>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return (
    <span className="justify-self-start rounded-control border border-line-strong bg-canvas px-2 py-0.5 text-fg">
      {children}
    </span>
  );
}

function Window(props: { label: string; Icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="min-w-0 flex-1 overflow-hidden rounded-control border border-line-strong bg-canvas">
      <div className="flex items-center gap-1.5 border-b border-line px-2 py-1 text-[11px]">
        <props.Icon size={11} /> {props.label}
      </div>
      <div className="px-2.5 py-2">{props.children}</div>
    </div>
  );
}

function Turn(props: { number: number; who: string; does: string }) {
  return (
    <li className="flex items-center gap-2.5">
      <span className="grid size-5 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">
        {props.number}
      </span>
      <span>
        <span className="font-semibold text-fg">{props.who}</span> {props.does}
      </span>
    </li>
  );
}

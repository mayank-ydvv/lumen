import {
  ArrowRight,
  BookOpen,
  CornerDownRight,
  Cpu,
  FileText,
  Folder,
  Globe,
  HardDrive,
  Image,
  Laptop,
  Mail,
  MemoryStick,
  Music,
  PencilLine,
  Router,
  Server,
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
  inside: {
    about: 'The processor works, the memory is like a desk, the disk is like a cupboard.',
    Body: () => (
      <div className="grid grid-cols-3 gap-2 text-center">
        <Part Icon={Cpu} name="Processor" does="works" />
        <Part Icon={MemoryStick} name="Memory" does="the desk" />
        <Part Icon={HardDrive} name="Disk" does="the cupboard" />
      </div>
    ),
  },
  system: {
    about: 'Your programs are on top, the operating system in the middle, the parts below.',
    Body: () => (
      <div className="flex flex-col gap-1.5 text-center text-[12px]">
        <div className="grid grid-cols-3 gap-1.5">
          <Box>Browser</Box>
          <Box>Music</Box>
          <Box>Terminal</Box>
        </div>
        <Box strong>Operating system</Box>
        <div className="grid grid-cols-3 gap-1.5">
          <Box>Processor</Box>
          <Box>Memory</Box>
          <Box>Disk</Box>
        </div>
      </div>
    ),
  },
  starting: {
    about: 'First the built-in program, then the operating system, its helpers, and your desktop.',
    Body: () => (
      <ol className="flex flex-col gap-2">
        <Turn number={1} who="Built-in program" does="checks the parts" />
        <Turn number={2} who="Operating system" does="comes from the disk" />
        <Turn number={3} who="Helpers" does="start one by one" />
        <Turn number={4} who="You" does="see your desktop" />
      </ol>
    ),
  },
  process: {
    about: 'One program on the disk, and two processes of it that are running.',
    Body: () => (
      <div className="flex items-center justify-center gap-4 text-[12px]">
        <Part Icon={BookOpen} name="Program" does="on the disk" />
        <ArrowRight size={16} className="text-fg-faint" />
        <div className="flex flex-col gap-1.5">
          <Box strong>Process 412</Box>
          <Box strong>Process 587</Box>
        </div>
      </div>
    ),
  },
  'turns-of-processor': {
    about: 'The processor changes between music, letter and browser many times each second.',
    Body: () => (
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-[12px]">
        <span>Music</span>
        <Slices on={[0, 3, 6, 9]} />
        <span>Letter</span>
        <Slices on={[1, 4, 7]} />
        <span>Browser</span>
        <Slices on={[2, 5, 8, 10, 11]} />
        <span className="col-start-2 text-right text-[11px] text-fg-faint">time</span>
      </div>
    ),
  },
  memory: {
    about: 'Memory is shared out: a big piece for the browser, smaller ones, and some is free.',
    Body: () => (
      <div className="flex gap-1 text-center text-[11.5px]">
        <Piece size={5}>Browser</Piece>
        <Piece size={3}>System</Piece>
        <Piece size={2}>Music</Piece>
        <Piece size={2} free>
          free
        </Piece>
      </div>
    ),
  },
  space: {
    about: 'A disk: films take most of it, then photos, the system and letters. Some is free.',
    Body: () => (
      <div className="flex gap-1 text-center text-[11.5px]">
        <Piece size={5}>Films</Piece>
        <Piece size={3}>Photos</Piece>
        <Piece size={3}>System</Piece>
        <Piece size={0.15}>{''}</Piece>
        <Piece size={2} free>
          free
        </Piece>
      </div>
    ),
  },
  endings: {
    about: 'jpg is a photo, mp3 is music, txt is text, html is a web page.',
    Body: () => (
      <div className="grid grid-cols-4">
        <Kept Icon={Image} name=".jpg" />
        <Kept Icon={Music} name=".mp3" />
        <Kept Icon={FileText} name=".txt" />
        <Kept Icon={Globe} name=".html" />
      </div>
    ),
  },
  network: {
    about:
      'Your computer is joined to the box at home, that to the internet, and that to a server.',
    Body: () => (
      <div className="flex items-start justify-between text-center">
        <Part Icon={Laptop} name="You" does="at home" />
        <ArrowRight size={14} className="mt-2 text-fg-faint" />
        <Part Icon={Router} name="The box" does="at home" />
        <ArrowRight size={14} className="mt-2 text-fg-faint" />
        <Part Icon={Globe} name="Internet" does="the world" />
        <ArrowRight size={14} className="mt-2 text-fg-faint" />
        <Part Icon={Server} name="Server" does="far away" />
      </div>
    ),
  },
  phishing: {
    about:
      'A message from “Your bank”, sent from help@bank-login.example: Your account is closed today! Enter your password here.',
    Body: () => (
      <Window label="Mail" Icon={Mail}>
        <p className="font-semibold text-fg">Your bank</p>
        <p className="font-mono text-[11px]">help@bank-login.example</p>
        <p className="mt-2">
          Your account will be closed <strong className="text-fg">today</strong>! Enter your
          password now:
        </p>
        <span className="mt-2 inline-block rounded-control border border-line-strong px-2 py-0.5 text-accent underline">
          Save my account
        </span>
      </Window>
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

function Part({ Icon, name, does }: { Icon: LucideIcon; name: string; does: string }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <Icon size={26} strokeWidth={1.5} className="text-accent" />
      <span className="text-[12px] font-semibold text-fg">{name}</span>
      <span className="text-[11.5px]">{does}</span>
    </div>
  );
}

function Box({ children, strong = false }: { children: ReactNode; strong?: boolean }) {
  return (
    <span
      className={`rounded-control border px-2 py-1 ${strong ? 'border-accent bg-accent-soft font-semibold text-fg' : 'border-line-strong bg-canvas'}`}
    >
      {children}
    </span>
  );
}

/** Twelve moments, those in `on` filled. */
function Slices({ on }: { on: readonly number[] }) {
  return (
    <span className="grid grid-cols-12 gap-0.5">
      {Array.from({ length: 12 }, (_, i) => (
        <span
          key={i}
          className={`h-4 rounded-[2px] ${on.includes(i) ? 'bg-accent' : 'bg-line-strong/40'}`}
        />
      ))}
    </span>
  );
}

function Piece(props: { size: number; free?: boolean; children: ReactNode }) {
  return (
    <span
      style={{ flexGrow: props.size, flexBasis: 0 }}
      className={`min-w-0 rounded-[4px] border py-3 ${props.free === true ? 'border-dashed border-line-strong' : 'border-accent bg-accent-soft text-fg'}`}
    >
      {props.children}
    </span>
  );
}

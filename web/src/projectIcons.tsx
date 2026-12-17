import {
  AudioLines,
  Baby,
  BookOpen,
  Bot,
  Box,
  BrainCircuit,
  Brain,
  Briefcase,
  Bug,
  Cable,
  Calendar,
  Camera,
  Car,
  ChartLine,
  CircuitBoard,
  Cloud,
  Code,
  Coffee,
  Cpu,
  Database,
  Dumbbell,
  Film,
  FlaskConical,
  Gamepad2,
  GitBranch,
  Globe,
  GraduationCap,
  HardDrive,
  Headphones,
  HeartPulse,
  House,
  Images,
  Keyboard,
  Lamp,
  Languages,
  LayoutDashboard,
  Leaf,
  Lightbulb,
  Lock,
  MapIcon,
  MessageCircle,
  Mic,
  Monitor,
  Mouse,
  Music,
  Network,
  NotebookPen,
  Package,
  Palette,
  PawPrint,
  PenLine,
  PenTool,
  Plane,
  Printer,
  Radio,
  Rocket,
  Rss,
  Scale,
  Search,
  Server,
  ShieldCheck,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Terminal,
  Users,
  Utensils,
  Video,
  Wallet,
  Watch,
  Workflow,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Project } from '../../src/types';
import { PROJECT_ICON_WORDS, type ProjectIconName } from '../../src/core/projectIcons';

/** The icons a project can have (src/core/projectIcons.ts), in the order the picker shows them. */
export const PROJECT_ICONS: Record<ProjectIconName, LucideIcon> = {
  watch: Watch,
  smartphone: Smartphone,
  bot: Bot,
  'brain-circuit': BrainCircuit,
  brain: Brain,
  cpu: Cpu,
  server: Server,
  'hard-drive': HardDrive,
  database: Database,
  camera: Camera,
  images: Images,
  palette: Palette,
  'pen-tool': PenTool,
  'layout-dashboard': LayoutDashboard,
  workflow: Workflow,
  cable: Cable,
  languages: Languages,
  'audio-lines': AudioLines,
  mic: Mic,
  music: Music,
  headphones: Headphones,
  'shield-check': ShieldCheck,
  lock: Lock,
  bug: Bug,
  code: Code,
  terminal: Terminal,
  'git-branch': GitBranch,
  package: Package,
  keyboard: Keyboard,
  mouse: Mouse,
  monitor: Monitor,
  'gamepad-2': Gamepad2,
  printer: Printer,
  box: Box,
  wrench: Wrench,
  'circuit-board': CircuitBoard,
  radio: Radio,
  network: Network,
  cloud: Cloud,
  globe: Globe,
  rss: Rss,
  'book-open': BookOpen,
  'graduation-cap': GraduationCap,
  'notebook-pen': NotebookPen,
  'pen-line': PenLine,
  'message-circle': MessageCircle,
  search: Search,
  'chart-line': ChartLine,
  wallet: Wallet,
  briefcase: Briefcase,
  rocket: Rocket,
  lightbulb: Lightbulb,
  sparkles: Sparkles,
  video: Video,
  film: Film,
  utensils: Utensils,
  coffee: Coffee,
  dumbbell: Dumbbell,
  'heart-pulse': HeartPulse,
  plane: Plane,
  car: Car,
  house: House,
  lamp: Lamp,
  leaf: Leaf,
  'paw-print': PawPrint,
  baby: Baby,
  'shopping-cart': ShoppingCart,
  calendar: Calendar,
  users: Users,
  scale: Scale,
  'flask-conical': FlaskConical,
  map: MapIcon,
};

export const PROJECT_ICON_ORDER = Object.keys(PROJECT_ICONS) as ProjectIconName[];

/** What an icon stands for, in a word (its first one), for tooltips and screen readers. */
export function projectIconLabel(icon: ProjectIconName): string {
  return PROJECT_ICON_WORDS[icon].split(' ')[0];
}

/** How many --project-N colors styles.css has. */
const PROJECT_COLORS = 6;

/**
 * A project's square in the sidebar: its icon, or its first letter until one is picked, white on the color that
 * follows its ID. Decorative: the project's name is always next to it or in a tooltip.
 */
export function ProjectMark({ project }: { project: Pick<Project, 'id' | 'name' | 'icon'> }) {
  const Icon = project.icon ? PROJECT_ICONS[project.icon] : null;
  return (
    <span
      className="project-mark"
      style={{ background: `var(--project-${(project.id % PROJECT_COLORS) + 1})` }}
      aria-hidden="true"
    >
      {Icon ? <Icon size={13} strokeWidth={2.25} /> : [...project.name][0]}
    </span>
  );
}

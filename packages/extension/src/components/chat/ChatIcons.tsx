import { useId } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronDown,
  Code2,
  Copy,
  ListTree,
  PanelLeft,
  Pencil,
  Pin,
  PlusCircle,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';

export function BrandLogo({ size = 20, className }: { size?: number; className?: string }) {
  const uid = useId();
  const bgId = `spark-logo-bg-${uid}`;
  const amberId = `spark-logo-amber-${uid}`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      aria-hidden="true"
      className={className}
      style={{ display: 'block', width: size, height: size, flexShrink: 0 }}
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3a3a42" />
          <stop offset="1" stopColor="#111113" />
        </linearGradient>
        <linearGradient id={amberId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fcd34d" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="120" height="120" rx="28" fill={`url(#${bgId})`} />
      <rect
        x="5.25"
        y="5.25"
        width="117.5"
        height="117.5"
        rx="26.75"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.32"
        strokeWidth="2.5"
      />
      <path fill="#ffffff" d="M56 26 Q60.5 62.5 96 70 Q60.5 77.5 56 114 Q51.5 77.5 16 70 Q51.5 62.5 56 26 Z" />
      <path fill={`url(#${amberId})`} d="M94 18 Q96 31 108 34 Q96 37 94 50 Q92 37 80 34 Q92 31 94 18 Z" />
    </svg>
  );
}

export const SidebarIcon = PanelLeft;
export const NewChatIcon = PlusCircle;
export const CloseIcon = X;
export const SendArrowIcon = ArrowUp;
export const StopSquareIcon = Square;
export const CopyIcon = Copy;
export const CheckIcon = Check;
export const ThinkIcon = Sparkles;
export const ChevronIcon = ChevronDown;
export const ToolTreeIcon = ListTree;
export const ToolCodeIcon = Code2;
export const PinIcon = Pin;
export const EditIcon = Pencil;
export const TrashIcon = Trash2;
export const SearchIcon = Search;
export const AlertIcon = AlertCircle;

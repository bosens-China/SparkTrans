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
  const glowId = `spark-logo-glow-${uid}`;
  const backId = `spark-logo-back-${uid}`;
  const frontId = `spark-logo-front-${uid}`;
  const sparkId = `spark-logo-spark-${uid}`;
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
        <linearGradient id={bgId} x1="10" y1="6" x2="118" y2="122" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#38bdf8" />
          <stop offset="0.52" stopColor="#3b82f6" />
          <stop offset="1" stopColor="#6366f1" />
        </linearGradient>
        <radialGradient id={glowId} cx="0.22" cy="0.18" r="0.72">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.34" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={backId} x1="20" y1="30" x2="78" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.46" />
          <stop offset="1" stopColor="#dbeafe" stopOpacity="0.26" />
        </linearGradient>
        <linearGradient id={frontId} x1="40" y1="42" x2="104" y2="106" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#f0f7ff" />
        </linearGradient>
        <linearGradient id={sparkId} x1="76" y1="12" x2="114" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fef08a" />
          <stop offset="0.48" stopColor="#fbbf24" />
          <stop offset="1" stopColor="#f97316" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="120" height="120" rx="28" fill={`url(#${bgId})`} />
      <rect x="4" y="4" width="120" height="120" rx="28" fill={`url(#${glowId})`} />
      <rect
        x="5.25"
        y="5.25"
        width="117.5"
        height="117.5"
        rx="26.75"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.35"
        strokeWidth="2.5"
      />
      <g transform="rotate(-7 49 62)">
        <rect
          x="22"
          y="34"
          width="54"
          height="58"
          rx="14"
          fill={`url(#${backId})`}
          stroke="#ffffff"
          strokeOpacity="0.52"
          strokeWidth="2"
        />
        <rect x="33" y="49" width="26" height="5.5" rx="2.75" fill="#ffffff" fillOpacity="0.62" />
        <rect x="33" y="61" width="19" height="5.5" rx="2.75" fill="#ffffff" fillOpacity="0.45" />
      </g>
      <rect x="44" y="46" width="58" height="58" rx="16" fill={`url(#${frontId})`} />
      <rect x="57" y="62" width="18" height="6.5" rx="3.25" fill="#3b82f6" />
      <rect x="57" y="75" width="32" height="6" rx="3" fill="#93c5fd" />
      <rect x="57" y="87" width="24" height="6" rx="3" fill="#bfdbfe" />
      <path
        fill={`url(#${sparkId})`}
        d="M93 13 Q96.5 29.5 113 33 Q96.5 36.5 93 53 Q89.5 36.5 73 33 Q89.5 29.5 93 13 Z"
      />
      <path
        fill="#fffbeb"
        fillOpacity="0.7"
        d="M93 21 Q94.8 30.8 103.5 33 Q94.8 35.2 93 45 Q91.2 35.2 82.5 33 Q91.2 30.8 93 21 Z"
      />
      <circle cx="71" cy="24" r="4" fill="#fef08a" />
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

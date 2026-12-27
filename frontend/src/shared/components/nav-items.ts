import { LayoutDashboard, Calculator, Ruler, FolderKanban, BookOpenCheck } from 'lucide-react';

export const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/calculator', label: 'Calculadora', icon: Calculator },
  { to: '/plans', label: 'Planos', icon: Ruler },
  { to: '/projects', label: 'Proyectos', icon: FolderKanban },
  { to: '/rules', label: 'Reglas NEC', icon: BookOpenCheck },
] as const;

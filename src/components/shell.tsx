import { Link, useLocation, useNavigate } from "@tanstack/solid-router";
import {
  Activity,
  Archive,
  BookOpen,
  Brain,
  Check,
  ChevronLeft,
  CircleHelp,
  Clock,
  Database,
  Copy,
  KeyRound,
  LayoutGrid,
  Mail,
  Menu,
  Layers,
  Lock,
  LogOut,
  PanelLeft,
  PencilLine,
  Repeat2,
  Rows3,
  Search,
  Settings2,
  User as UserIcon,
  Waypoints,
  X,
} from "~/components/icons";
import { For, Show, createMemo, createSignal, onSettled } from "solid-js";
import type { JSX } from "@solidjs/web";

import { adminStatus } from "~/lib/admin-api";
import { assistantStatus } from "~/lib/assistant-api";
import { useAssistantNotices } from "~/lib/assistant-notices";
import { assistantOpen, registerAssistantScreen, toggleAssistant } from "~/lib/assistant-panel-state";
import { assistantRouteMissing } from "~/components/assistant-panel";
import { PAGE_BAR } from "~/components/page-bar";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Tooltip } from "~/components/tooltip";
import { useQuery } from "~/lib/query";
import { useCopyFeedback } from "~/components/copy-button";
import { StaleNotice } from "~/components/stale-notice";
import { PasswordChangeDialog } from "~/components/password-change-dialog";
import { ParentLink } from "~/components/parent-link";
import { Modal } from "~/components/modal";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { ScrollArea } from "~/components/scroll-area";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
} from "~/components/ui/sidebar";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "~/components/ui/breadcrumb";
import { useShellSearch } from "~/components/shell-search";
import { LanguageSwitcher, ThemeToggle, userInitials } from "~/components/user-menu";
import {
  authMe,
  canManageUsers,
  isAdminTier,
  signOut,
  tier,
  type Tier,
} from "~/lib/auth";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

// Shell da área administrativa (protótipo Paper, IA de dois níveis).
//
// Estrutura fixa do artboard:
//   [Sidebar 220px | conteúdo encostado, header com borda, body p-4]
//
// O nível NÃO vem de dropdown: a sidebar de escopo aparece porque a rota é de
// escopo (`/s/{ws}/{proj}/...`). Foi decisão de design — um seletor de escopo
// competindo com a navegação foi descartado.

export interface NavItem {
  icon: (props: { size?: number; class?: string }) => JSX.Element;
  label: () => string;
  to: string;
  params?: Record<string, string>;
  badge?: () => number | undefined;
}

export interface NavGroup {
  title?: () => string;
  items: NavItem[];
}

export interface ScopeRef {
  workspace: string;
  project: string;
}

interface ShellProps {
  /** `server` = sidebar global; `scope` = sidebar do workspace/projeto ativo. */
  level: "server" | "scope";
  scope?: ScopeRef;
  /** Slot esquerdo do header: título (servidor) ou breadcrumb (escopo). */
  heading: JSX.Element;
  /** Linha sob o título, no mesmo bloco do header. */
  description?: JSX.Element;
  /** Ajuda da página, imediatamente à direita do título. */
  help?: JSX.Element;
  /** Slot direito do header: status e ações. */
  actions?: JSX.Element;
  /** Contagem da fila de pending writes, quando conhecida. */
  pendingCount?: number;
  /** O corpo tem a altura exata da viewport; o filho cuida do próprio scroll. O que não couber no mínimo dele rola na página. */
  fill?: boolean;
  /** Último item da faixa de breadcrumb. Com `scope`, o trilho é Workspaces / workspace / projeto / tela. */
  screen?: string;
  /** Substitui o trilho padrão. O último item não é link. */
  crumb?: { label: string; params?: Record<string, string>; to?: string }[];
  /** Faixa da própria tela, no lugar do trilho; como ele, não rola com o conteúdo. */
  bar?: JSX.Element;
  children: JSX.Element;
}

export function serverGroups(current: Tier): NavGroup[] {
  const admin = isAdminTier(current);
  const groups: NavGroup[] = [
    {
      items: [
        { icon: LayoutGrid, label: () => m.nav_overview(), to: "/" },
        { icon: Layers, label: () => m.nav_workspaces(), to: "/workspaces" },
        { icon: CircleHelp, label: () => m.nav_help(), to: "/help" },
      ],
    },
  ];

  // Sessões/Atividade/Auditoria são `/admin/*`: sem capability Admin o engine
  // responde 401, então não podem aparecer. O Grafo sai de `/api/v1/graph`
  // (leitura pública) e fica para todos os degraus.
  const monitoring: NavItem[] = [];
  if (admin) {
    monitoring.push(
      { icon: Clock, label: () => m.nav_sessions(), to: "/sessions" },
      { icon: Activity, label: () => m.nav_activity(), to: "/activity" },
      { icon: Rows3, label: () => m.nav_audit(), to: "/audit" },
    );
  }
  monitoring.push({ icon: Waypoints, label: () => m.nav_graph(), to: "/graph" });
  groups.push({ title: () => m.nav_group_monitoring(), items: monitoring });

  // Autoatendimento (`/management/v1/*` + `/auth/password`): só sessão
  // humana real (`root`/`user`) — o engine recusa bearer e anônimo.
  if (current === "root" || current === "user") {
    groups.push({
      title: () => m.nav_group_account(),
      items: [
        { icon: Lock, label: () => m.nav_access(), to: "/access" },
        { icon: Clock, label: () => m.nav_my_sessions(), to: "/my-sessions" },
      ],
    });
  }

  // O grupo Administração inteiro depende de Admin. Para `user`, `anonymous`
  // e degraus indeterminados ele nem é montado.
  if (admin) {
    const administration: NavItem[] = [];
    // `UserManagement` é root-only inclusive no modo anônimo.
    if (canManageUsers(current)) {
      administration.push({ icon: UserIcon, label: () => m.nav_users(), to: "/users" });
    }
    administration.push(
      { icon: Settings2, label: () => m.nav_ops(), to: "/ops" },
      { icon: Archive, label: () => m.nav_backups(), to: "/backups" },
      { icon: Database, label: () => m.nav_config(), to: "/config" },
    );
    groups.push({ title: () => m.nav_group_admin(), items: administration });
  }

  return groups;
}

export function scopeGroups(scope: ScopeRef, current: Tier, pending?: number): NavGroup[] {
  const params = { workspace: scope.workspace, project: scope.project };
  const admin = isAdminTier(current);
  const items: NavItem[] = [];

  // Modo usuário (protótipo `Wiki · Tier usuário`): sem as telas
  // administrativas, o escopo abre pela visão geral do projeto e oferece o
  // grafo — ambos leitura de `/api/v1`.
  if (!admin) {
    items.push({
      icon: LayoutGrid,
      label: () => m.nav_overview(),
      to: "/s/$workspace/$project/overview",
      params,
    });
  }

  items.push(
    { icon: BookOpen, label: () => m.nav_wiki(), to: "/s/$workspace/$project", params },
    {
      icon: Clock,
      label: () => m.nav_sessions(),
      to: "/s/$workspace/$project/sessions",
      params,
    },
    {
      icon: Repeat2,
      label: () => m.nav_handoffs(),
      to: "/s/$workspace/$project/handoffs",
      params,
    },
  );

  // Pending writes e Operações são `/admin/*`: um token de usuário do banco
  // recebe 401 nessas rotas, então elas não entram na sidebar dele.
  if (admin) {
    items.push({
      icon: Mail,
      label: () => m.nav_messages(),
      to: "/s/$workspace/$project/messages",
      params,
    });
    items.push({
      icon: PencilLine,
      label: () => m.nav_pending(),
      to: "/s/$workspace/$project/pending",
      params,
      badge: () => pending,
    });
  } else {
    items.push({ icon: Waypoints, label: () => m.nav_graph(), to: "/graph" });
  }

  const groups: NavGroup[] = [{ items }];

  if (admin) {
    groups.push({
      title: () => m.nav_group_maintenance(),
      items: [
        {
          icon: Settings2,
          label: () => m.nav_ops(),
          to: "/s/$workspace/$project/ops",
          params,
        },
      ],
    });
  }

  return groups;
}

function NavRow(props: { collapsed?: boolean; item: NavItem; onNavigate?: () => void }) {
  const location = useLocation();
  // Ativo = match exato. Prefixo marcaria a Wiki como ativa em toda subrota do
  // escopo (`/sessions`, `/pending`), que é justamente o que o protótipo evita.
  const href = createMemo(() => {
    let out: string = props.item.to;
    for (const [key, value] of Object.entries(props.item.params ?? {})) {
      out = out.replace(`$${key}`, encodeURIComponent(value));
    }
    return out;
  });
  const active = createMemo(() => decodeURIComponent(location().pathname) === decodeURIComponent(href()));

  const button = () => (
    <SidebarMenuButton
      as={Link}
      to={props.item.to}
      params={props.item.params as never}
      isActive={active()}
      // O roteador marca `aria-current` sozinho, e por prefixo: sem isto a Wiki
      // sairia como página atual em toda subrota do escopo.
      activeOptions={{ exact: true, includeSearch: false }}
      class={cn(
        "text-foreground",
        props.collapsed ? "justify-center" : "w-full gap-2 px-2 py-1.5",
        !props.collapsed && props.item.badge?.() && "pr-10",
        active() ? "bg-active-item font-medium" : "hover:bg-hover",
      )}
      aria-current={active() ? "page" : undefined}
      aria-label={props.collapsed ? t(props.item.label) : undefined}
      onClick={props.onNavigate}
    >
      {props.item.icon({ size: 14, class: "shrink-0" })}
      <Show when={!props.collapsed}>
        <span class="min-w-0 flex-1 truncate">{t(props.item.label)}</span>
      </Show>
    </SidebarMenuButton>
  );

  return (
    <SidebarMenuItem>
      <Show when={props.collapsed} fallback={button()}>
        <Tooltip class="inline-flex w-full justify-center" content={t(props.item.label)} side="right">
          {button()}
        </Tooltip>
      </Show>
      <Show when={!props.collapsed && props.item.badge?.()}>
        {(count) => (
          <SidebarMenuBadge class="right-2 rounded bg-muted px-1.5 text-muted-foreground">
            {count()}
          </SidebarMenuBadge>
        )}
      </Show>
    </SidebarMenuItem>
  );
}

// Rodapé da sidebar. Mostra o papel humano e a identidade retornada por
// `/auth/me`; detalhes do mecanismo de autenticação ficam na tela Acesso.
function roleLabel(current: Tier): string {
  switch (current) {
    case "root":
      return m.role_root();
    case "anonymous-admin":
      return m.role_anonymous_admin();
    case "user":
      return m.role_user();
    default:
      return m.role_anonymous();
  }
}

export function UserMenu() {
  const [open, setOpen] = createSignal(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = createSignal(false);
  let avatarButton: HTMLButtonElement | undefined;
  const navigate = useNavigate();

  const label = () => authMe()?.name || authMe()?.username || "—";
  const initials = () => {
    const l = label();
    return l !== "—" ? userInitials(l) : "?";
  };

  const doSignOut = async () => {
    setOpen(false);
    await signOut();
    navigate({ to: "/login" });
  };

  return (
    <div class="relative">
      <DropdownMenu
          open={open()}
          onOpenChange={setOpen}
          onAction={(value) => {
            if (value === "password") setPasswordDialogOpen(true);
            if (value === "signout") void doSignOut();
          }}
        >
          <Tooltip content={label() === "—" ? undefined : label()}>
          <DropdownMenuTrigger
            ref={avatarButton}
            class="inline-flex size-8 shrink-0 items-center justify-center rounded-full outline-none transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            type="button"
            aria-label={label()}
            onKeyDown={(event) => {
              if (event.key === "Tab" && open()) setOpen(false);
            }}
          >
            <span class="grid size-8 place-items-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground">
              {initials()}
            </span>
          </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent
            side="bottom"
            align="end"
            sideOffset={4}
            finalFocus={passwordDialogOpen() ? "none" : avatarButton}
            class="w-56 overflow-hidden rounded-lg border border-hairline bg-popover p-1 text-popover-foreground shadow-xl"
          >
            <div class="flex items-center gap-3 px-2 py-1.5">
              <span class="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">
                {initials()}
              </span>
              <span class="flex min-w-0 flex-col leading-tight">
                <span class="truncate text-sm font-medium">{label()}</span>
                <span class="truncate text-xs text-muted-foreground">{t(() => roleLabel(tier()))}</span>
              </span>
            </div>
            <DropdownMenuItem class="gap-2 px-2 py-1.5" value="password">
              <KeyRound class="shrink-0 text-muted-foreground" size={15} />
              <span class="truncate">{t(() => m.nav_change_password())}</span>
            </DropdownMenuItem>
            <DropdownMenuItem class="gap-2 px-2 py-1.5" value="signout">
              <LogOut class="shrink-0 text-muted-foreground" size={15} />
              <span class="truncate">{t(() => m.user_menu_signout())}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      <Show when={passwordDialogOpen()}>
        <PasswordChangeDialog
          returnFocusTo={avatarButton ?? null}
          onClose={() => setPasswordDialogOpen(false)}
        />
      </Show>
    </div>
  );
}

// Conteúdo da sidebar, compartilhado entre o painel fixo (desktop) e o
// overlay móvel — a versão móvel mantém os rótulos mesmo com o desktop recolhido.
function SidebarItems(props: {
  collapsed?: boolean;
  groups: NavGroup[];
  level: ShellProps["level"];
  scope?: ScopeRef;
  searchTestId: string;
  onSearch: () => void;
  onNavigate?: () => void;
}) {
  const { isMobile, openMobile } = useSidebar();
  const collapsed = () => props.collapsed && !isMobile() && !openMobile();
  const searchTestId = () => (isMobile() || openMobile() ? "search-trigger-mobile" : props.searchTestId);

  return (
    <>
      <SidebarHeader class="gap-4 p-0">
        <div class={cn("flex items-center gap-2 px-1", collapsed() && "justify-center px-0")}>
          <Brain class="shrink-0 text-foreground" size={22} />
          <Show when={!collapsed()}>
            <div class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-sm font-semibold leading-tight">{t(() => m.brand_name())}</span>
              <span class="truncate text-xs leading-tight text-muted-foreground">{t(() => m.brand_subtitle())}</span>
            </div>
            <Tooltip content={t(() => m.search_placeholder())} side="bottom">
              <Button
                class="shrink-0 text-muted-foreground"
                data-testid={searchTestId()}
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t(() => m.search_placeholder())}
                onClick={() => props.onSearch()}
              >
                <Search size={16} />
              </Button>
            </Tooltip>
          </Show>
        </div>
        <Show when={collapsed()}>
          <Tooltip class="inline-flex self-center" content={t(() => m.search_placeholder())} side="right">
            <Button
              class="self-center text-muted-foreground"
              data-testid={searchTestId()}
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t(() => m.search_placeholder())}
              onClick={() => props.onSearch()}
            >
              <Search size={16} />
            </Button>
          </Tooltip>
        </Show>

        <Show when={props.level === "scope" && props.scope}>
          {(scope) => (
            <Tooltip
              class={collapsed() ? "inline-flex justify-center" : "flex w-full min-w-0"}
              content={collapsed() ? `${scope().workspace}/${scope().project}` : undefined}
              side="right"
            >
              <ParentLink
                to="/s/$workspace/$project"
                params={{ project: scope().project, workspace: scope().workspace }}
                class={cn(
                  "flex items-center rounded-md py-1 text-sm text-muted-foreground outline-none transition hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                  collapsed() ? "justify-center px-0" : "w-full gap-1.5 px-2",
                )}
                aria-label={collapsed() ? `${scope().workspace}/${scope().project}` : undefined}
              >
                <ChevronLeft class="shrink-0" size={13} />
                <Show when={!collapsed()}>
                  <span class="min-w-0 truncate">
                    {scope().workspace}/{scope().project}
                  </span>
                </Show>
              </ParentLink>
            </Tooltip>
          )}
        </Show>
      </SidebarHeader>

      <SidebarContent class="overflow-hidden">
        <ScrollArea fill class="min-h-0 flex-1">
        <div class="flex flex-col gap-4">
          <For each={props.groups}>
            {(group) => (
              <SidebarGroup class="gap-0.5 p-0">
                <Show when={group.title && !collapsed()}>
                  {(_) => (
                    <SidebarGroupLabel class="h-auto px-2 pb-1 text-[11px] font-normal uppercase tracking-wide text-muted-foreground/60">
                      {t(group.title!)}
                    </SidebarGroupLabel>
                  )}
                </Show>
                <SidebarMenu class="gap-0.5">
                  <For each={group.items}>
                    {(item) => <NavRow collapsed={collapsed()} item={item} onNavigate={props.onNavigate} />}
                  </For>
                </SidebarMenu>
              </SidebarGroup>
            )}
          </For>
        </div>
        </ScrollArea>
      </SidebarContent>

      <SidebarFooter class="p-0">
        <div class={cn("flex", collapsed() ? "justify-center" : "justify-end")}>
          <AboutButton />
        </div>
      </SidebarFooter>
    </>
  );
}

function AboutButton() {
  const [open, setOpen] = createSignal(false);
  const status = useQuery(() => ({
    queryKey: ["admin", "status"],
    queryFn: adminStatus,
    enabled: open(),
  }));

  return (
    <>
      <Tooltip content={t(() => m.about_label())} side="right">
      <Button
        aria-label={t(() => m.about_label())}
        class="text-muted-foreground"
        size="icon-sm"
        type="button"
        variant="ghost"
        onClick={() => setOpen(true)}
      >
        <CircleHelp />
      </Button>
      </Tooltip>
      <Show when={open()}>
        <AboutDialog version={status.data?.version} onClose={() => setOpen(false)} />
      </Show>
    </>
  );
}

function AboutDialog(props: { version?: string; onClose: () => void }) {
  return (
    <Modal
      title={t(() => m.brand_name())}
      titleId="about-dialog-title"
      titleClass="order-2 text-sm font-semibold"
      class="w-full max-w-[calc(100%-2rem)] items-center gap-3 p-6 text-center sm:max-w-sm"
      onClose={props.onClose}
    >
          <Button
            aria-label={t(() => m.about_close())}
            class="absolute top-2 right-2"
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={props.onClose}
          >
            <X />
          </Button>
      <Brain class="order-1 text-foreground" size={32} />
      <div class="order-3 -mt-2 flex flex-col gap-1">
        <p class="text-sm text-muted-foreground">{t(() => m.brand_subtitle())}</p>
      </div>
      <div class="order-4">
        <Show when={props.version}>
            {(version) => (
              <Tooltip content={t(() => m.overview_engine_status_hint())}>
                <span class="cursor-default rounded-full border border-hairline px-2.5 py-0.5 text-xs text-muted-foreground">
                  {t(() => m.overview_engine_status({ version: version() }))}
                </span>
              </Tooltip>
            )}
        </Show>
      </div>
      <p class="order-5 text-sm text-muted-foreground">{t(() => m.about_description())}</p>
    </Modal>
  );
}

// Sidebar de largura fixa: 220px expandida, rail de 52px no modo ícones (como
// no pinar). Redimensionar foi removido por decisão de design — só o estado
// colapsado persiste entre sessões.
const SIDEBAR_WIDTH = 220;
const SIDEBAR_RAIL_WIDTH = 52;
const SIDEBAR_COLLAPSED_KEY = "ai-memory-ui.sidebar-collapsed";

function loadSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
  } catch {
    return false; // storage indisponível — começa expandida
  }
}

/** Faixa de breadcrumb: só escopo (`/s/$workspace/$project/...`) e trilho explícito (detalhe de workspace). Tela de servidor não tem faixa — ela não está dentro de outra. */
export function crumbItems(props: ShellProps): { label: string; params?: Record<string, string>; to?: string }[] {
  // Trilho de um item só é título, não caminho (a tela não está dentro de
  // outra): só um trilho com pai, como Workspaces / <workspace>, vira faixa.
  if (props.crumb) return props.crumb.length > 1 ? props.crumb : [];
  if (!props.screen) return [];
  if (props.level === "scope" && props.scope) {
    const scope = props.scope;
    return [
      { label: t(() => m.nav_workspaces()), to: "/workspaces" },
      {
        label: scope.workspace,
        params: { workspace: scope.workspace },
        to: "/workspaces/$workspace",
      },
      {
        label: scope.project,
        params: { project: scope.project, workspace: scope.workspace },
        to: "/s/$workspace/$project",
      },
      { label: props.screen },
    ];
  }
  return [];
}

export function Shell(props: ShellProps) {
  const groups = createMemo(() =>
    props.level === "scope" && props.scope
      ? scopeGroups(props.scope, tier(), props.pendingCount)
      : serverGroups(tier()),
  );
  // A busca vive no shell: um único estado para o gatilho da sidebar e para o
  // atalho ⌘K, em vez de cada tela montar a própria paleta.
  const search = useShellSearch();
  const [mobileNavOpen, setMobileNavOpen] = createSignal(false);
  // Assistente (E4a): o status decide se o botão aparece — um engine sem a
  // rota `/assistant/*` (404) não oferece o painel; `available: false` é
  // decisão do painel (avisa e trava o envio). O botão vive na área de ações
  // do cabeçalho, presente em toda tela; o painel vive na rota raiz
  // (`assistant-dock.tsx`) e a navegação não o desmonta.
  const assistantStatusQuery = useQuery(() => ({
    queryFn: assistantStatus,
    queryKey: ["assistant", "status"],
    retry: false,
  }));
  let assistantButton: HTMLButtonElement | undefined;
  const { urgent } = useAssistantNotices();
  const assistantLabel = () =>
    t(() => {
      if (urgent() === 0) return m.assistant_toggle();
      return urgent() === 1 ? m.assistant_toggle_one({ count: 1 }) : m.assistant_toggle_n({ count: urgent() });
    });
  onSettled(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = (event: MediaQueryListEvent | MediaQueryList) => {
      if (event.matches) setMobileNavOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    closeOnDesktop(desktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  });

  const [collapsed, setCollapsed] = createSignal(loadSidebarCollapsed());
  const updateCollapsed = (next: boolean) => {
    setCollapsed(next);
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      // storage indisponível — o estado vale só para a sessão
    }
  };
  const toggleCollapsed = () => updateCollapsed(!collapsed());

  onSettled(() =>
    registerAssistantScreen({
      button: () => assistantButton,
      scope: () => (props.level === "scope" ? (props.scope ?? null) : null),
      sidebarWidth: () => (collapsed() ? SIDEBAR_RAIL_WIDTH : SIDEBAR_WIDTH),
    }),
  );

  return (
    <SidebarProvider
      open={!collapsed()}
      onOpenChange={(open) => updateCollapsed(!open)}
      openMobile={mobileNavOpen()}
      onOpenMobileChange={setMobileNavOpen}
      class="bg-sidebar-bg text-foreground"
    >
      <Sidebar
        aria-label={t(() => m.nav_primary_aria())}
        mobileCloseLabel={t(() => m.nav_close_aria())}
      >
        <SidebarItems
          collapsed={collapsed()}
          groups={groups()}
          level={props.level}
          scope={props.scope}
          searchTestId="search-trigger"
          onSearch={() => search.open()}
          onNavigate={() => setMobileNavOpen(false)}
        />
      </Sidebar>

      <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-content-bg">
        <header class="relative z-20 flex h-13 shrink-0 items-center justify-between gap-3 border-b border-hairline px-4 py-2">
          <div class="flex min-w-0 items-center gap-2">
            <Button
              data-sidebar-mobile-trigger
              class="-ml-1 size-[26px] rounded-md text-muted-foreground lg:hidden"
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t(() => m.nav_open_aria())}
              aria-expanded={mobileNavOpen() ? "true" : "false"}
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu class="size-[18px]" />
            </Button>
            <Tooltip class="hidden lg:inline-flex" content={t(() => m.shell_toggle_sidebar())} side="bottom">
              <Button
                class="-ml-1 hidden size-[25px] rounded-md text-muted-foreground lg:inline-flex aria-expanded:not-hover:bg-transparent aria-expanded:not-hover:text-muted-foreground"
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-expanded={!collapsed() ? "true" : "false"}
                aria-label={t(() => m.shell_toggle_sidebar())}
                onClick={toggleCollapsed}
              >
                <PanelLeft class="size-[17px]" />
              </Button>
            </Tooltip>
            <div class="flex min-w-0 flex-col">
              <div class="flex min-w-0 items-center gap-0.5">
                <div class="min-w-0 truncate text-sm font-medium leading-tight">{props.heading}</div>
                <Show when={props.help}>
                  <div class="shrink-0">{props.help}</div>
                </Show>
              </div>
              <Show when={props.description}>
                <div class="truncate text-xs leading-tight text-muted-foreground">{props.description}</div>
              </Show>
            </div>
          </div>
          <div class="ml-auto flex shrink-0 items-center gap-2">
            <Show when={props.actions}>
              <div class="flex items-center gap-2 text-xs text-muted-foreground">{props.actions}</div>
            </Show>
            <Show when={!assistantRouteMissing(assistantStatusQuery.error)}>
              <Tooltip content={assistantLabel()} side="bottom">
                <Button
                  aria-expanded={assistantOpen() ? "true" : "false"}
                  aria-label={assistantLabel()}
                  class="relative"
                  ref={(element) => {
                    assistantButton = element;
                  }}
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={toggleAssistant}
                >
                  <Brain size={16} />
                  <Show when={urgent() > 0}>
                    <Badge
                      aria-hidden="true"
                      class="pointer-events-none absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 tabular-nums"
                      data-testid="assistant-notice-count"
                    >
                      {urgent() > 9 ? "9+" : urgent()}
                    </Badge>
                  </Show>
                </Button>
              </Tooltip>
            </Show>
            <div class="flex items-center gap-0.5">
              <LanguageSwitcher />
              <ThemeToggle />
            </div>
            <UserMenu />
          </div>
        </header>
        {/* `min-h-full` numa coluna flex: a tela que põe a tabela em
            `flex-auto` dá a ela a altura que sobra (`DataGrid`), e a página só
            rola quando os mínimos não cabem. */}
        {/* O cabeçalho vai de ponta a ponta; só o miolo cede o lugar do painel
            do assistente, e é ele o contêiner `app` dos pontos de quebra. */}
        <div
          class="@container/app flex min-h-0 min-w-0 flex-1 flex-col"
          style={{ "margin-right": "var(--assistant-width, 0px)" }}
        >
          {/* Fora da rolagem: o caminho fica à vista em qualquer ponto da página. */}
          <Show when={crumbItems(props).length > 0}>
            <CrumbBar items={crumbItems(props)} scope={props.level === "scope" ? props.scope : undefined} />
          </Show>
          {props.bar}
          <ScrollArea fill class="min-h-0 flex-1">
            <div
              class={
                props.fill
                  ? "flex h-full flex-col gap-4 p-4"
                  : "flex min-h-full flex-col gap-4 p-4"
              }
            >
              <StaleNotice />
              {props.children}
            </div>
          </ScrollArea>
        </div>
      </div>

      {search.palette()}
    </SidebarProvider>
  );
}

// Nome da tela no header. Workspace e projeto ficam no seletor da sidebar.
export function ScopeBreadcrumb(props: { scope: ScopeRef; screen: string }) {
  return <span>{props.screen}</span>;
}

/** Texto copiado na faixa de breadcrumb de uma tela de escopo: só `workspace/project` (nomes reais, sem o rótulo da tela). */
export function scopeCopyText(scope: ScopeRef): string {
  return `${scope.workspace}/${scope.project}`;
}

/** Texto copiado na leitura de página: o `path` da página na wiki, como recebido (`notes/foo.md`). */
export function pageCopyText(path: string): string {
  return path;
}

function CopyPathButton(props: { text: string }) {
  const feedback = useCopyFeedback();
  // O conteúdo copiado é o escopo (`ws/proj`), não um caminho de página:
  // o rótulo diz "Copiar escopo" (decisão B1-9) para a cópia não parecer
  // um caminho de rota ou de página.
  const copyLabel = () =>
    feedback.state() === "copied"
      ? t(() => m.page_scope_copied())
      : feedback.state() === "failed"
        ? t(() => m.copy_failed())
        : t(() => m.page_copy_scope());

  return (
    <Tooltip class="inline-flex" content={copyLabel()}>
      <Button
        aria-label={copyLabel()}
        class="size-5 shrink-0 rounded-sm text-muted-foreground"
        type="button"
        variant="ghost"
        size="icon-xs"
        onClick={() => void feedback.copy(props.text)}
      >
        <Show when={feedback.state() === "copied"} fallback={<Copy size={12} />}>
          <Check size={12} />
        </Show>
      </Button>
    </Tooltip>
  );
}

function CrumbBar(props: {
  items: { label: string; params?: Record<string, string>; to?: string }[];
  scope?: ScopeRef;
}) {
  return (
    <Breadcrumb
      aria-label={t(() => m.nav_breadcrumb_aria())}
      class={cn(PAGE_BAR, "py-1")}
    >
      <BreadcrumbList class="min-w-0 gap-1 text-xs text-muted-foreground">
        <For each={props.items}>
          {(item, index) => {
            const last = () => index() === props.items.length - 1;
            return (
              <BreadcrumbItem>
                <Show when={index() > 0}>
                  <BreadcrumbSeparator class="opacity-40">/</BreadcrumbSeparator>
                </Show>
                <Show
                  when={!last() && item.to}
                  fallback={
                    last() ? (
                      <BreadcrumbPage class="truncate font-medium text-foreground">
                        {item.label}
                      </BreadcrumbPage>
                    ) : (
                      <span class="truncate">{item.label}</span>
                    )
                  }
                >
                  <BreadcrumbLink
                    as={ParentLink}
                    class="truncate rounded-sm hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    params={item.params as never}
                    to={item.to!}
                  >
                    {item.label}
                  </BreadcrumbLink>
                </Show>
              </BreadcrumbItem>
            );
          }}
        </For>
        <Show when={props.scope}>
          {(scope) => (
            <BreadcrumbItem>
              <CopyPathButton text={scopeCopyText(scope())} />
            </BreadcrumbItem>
          )}
        </Show>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

import { useEffect, useState } from 'react';
import type {
  AuthResponse,
  AuthUser,
  ConversationLimits,
  GradingLimits,
} from '@hanyu/shared';
import { ApiError, deleteJson, getJson, postJson } from './api';
import { AuthForm } from './AuthForm';
import { EmailLinkPage } from './EmailLinkPage';
import { parseEmailLink } from './emailLinks';
import { ComponentLibrary } from './ComponentLibrary';
import { Converse } from './Converse';
import { Grammar } from './Grammar';
import { GearIcon, HourglassIcon, ThemeIcon } from './icons';
import { Listening } from './Listening';
import { useActivity } from './local/activity';
import { useConversationLimits } from './local/conversationLimits';
import { useGradingLimits } from './local/gradingLimits';
import { LocalDataProvider, useLocalData } from './local/LocalData';
import { disableReminders } from './local/push';
import { LocalStore } from './local/store';
import { Practice } from './Practice';
import { Progress } from './Progress';
import { Reading } from './Reading';
import { navigate, navigateUp, useRoute, type Route } from './route';
import { SessionRunner } from './SessionRunner';
import { Settings } from './Settings';
import { SyncIndicator } from './SyncIndicator';
import { useTheme } from './theme';
import { Translate } from './Translate';

// The last signed-in user, so the app can start without the server (offline).
const USER_KEY = 'hanyu.user';

function cachedUser(): AuthUser | null {
  try {
    const json = localStorage.getItem(USER_KEY);
    return json ? (JSON.parse(json) as AuthUser) : null;
  } catch {
    return null;
  }
}

function cacheUser(user: AuthUser | null) {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    // Storage unavailable: the app just can't start offline.
  }
}

type Section = 'practice' | 'converse' | 'grammar' | 'progress' | 'settings';

// Each section's icon is the character for it.
const TABS: readonly {
  id: Exclude<Section, 'settings'>;
  label: string;
  glyph: string;
}[] = [
  { id: 'practice', label: 'Practice', glyph: '练' },
  { id: 'converse', label: 'Converse', glyph: '会' },
  { id: 'grammar', label: 'Grammar', glyph: '语' },
  { id: 'progress', label: 'Progress', glyph: '进' },
];

/** The tab a view belongs to: sessions and the exercise library are practice. */
function sectionOf(route: Route): Section {
  switch (route.name) {
    case 'read':
    case 'listen':
    case 'translate':
    case 'components':
    case 'study':
      return 'practice';
    default:
      return route.name;
  }
}

/** How many gradings are left in the last 24 hours (the translation budget). */
function GradingBudget({ limits }: { limits: GradingLimits }) {
  const left = Math.max(0, limits.dailyLimit - limits.used);
  const out = left === 0 || limits.unavailable !== null;
  const title =
    limits.unavailable ??
    `${left} of ${limits.dailyLimit} translation gradings left in the last 24 hours`;
  return (
    <span className={`budget ${out ? 'out' : ''}`} title={title}>
      <span lang="zh-Hans" aria-hidden="true">
        评
      </span>
      <span aria-hidden="true">
        {limits.unavailable !== null && left > 0 ? '–' : left}
      </span>
      <span className="visually-hidden">{title}</span>
    </span>
  );
}

/** How many conversation messages are left in the last 24 hours. */
function ConversationBudget({ limits }: { limits: ConversationLimits }) {
  const left = Math.max(0, limits.dailyLimit - limits.used);
  const out = left === 0 || limits.unavailable !== null;
  const title =
    limits.unavailable ??
    `${left} of ${limits.dailyLimit} conversation messages left in the last 24 hours`;
  return (
    <span className={`budget ${out ? 'out' : ''}`} title={title}>
      <span lang="zh-Hans" aria-hidden="true">
        会
      </span>
      <span aria-hidden="true">
        {limits.unavailable !== null && left > 0 ? '–' : left}
      </span>
      <span className="visually-hidden">{title}</span>
    </span>
  );
}

export function App() {
  // undefined: still checking for an existing session.
  const [user, setUserState] = useState<AuthUser | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const setUser = (next: AuthUser | null) => {
    cacheUser(next);
    setUserState(next);
  };

  useEffect(() => {
    getJson<AuthResponse>('/auth/me')
      .then(({ user }) => setUser(user))
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 401) {
          setUser(null);
          return;
        }
        // Can't reach the server: study offline as the last user, if any.
        const offlineUser = cachedUser();
        if (offlineUser) setUserState(offlineUser);
        else setError(String(err));
      });
  }, []);

  // Links from emails work signed in or out.
  const emailLink = parseEmailLink(
    window.location.pathname,
    window.location.search,
  );
  if (emailLink) return <EmailLinkPage link={emailLink} />;

  if (user) {
    return (
      <LocalDataProvider userId={user.id}>
        <Home
          user={user}
          onUserChange={setUser}
          onSignedOut={() => setUser(null)}
        />
      </LocalDataProvider>
    );
  }
  return (
    <main className="welcome">
      <h1 lang="zh-Hans">汉语</h1>
      <p className="tagline">Learning to read Chinese, one review at a time.</p>
      {error ? (
        <p className="status">Can’t reach the server: {error}</p>
      ) : user === undefined ? (
        <p className="status">Loading…</p>
      ) : (
        <AuthForm onSignedIn={setUser} />
      )}
    </main>
  );
}

function Home({
  user,
  onUserChange,
  onSignedOut,
}: {
  user: AuthUser;
  onUserChange: (user: AuthUser) => void;
  onSignedOut: () => void;
}) {
  const { sync, status } = useLocalData();
  const route = useRoute();
  const tab = sectionOf(route);
  const study = route.name === 'study' ? route : null;
  const studying = study?.mode ?? null;

  // Refetched on changing view, to pick up what was just done there.
  const activity = useActivity(`${route.name}:${studying}`);
  const limits = useGradingLimits(`${route.name}:${studying}`);
  const chatLimits = useConversationLimits(`${route.name}:${studying}`);

  // The server session ended (expired, or signed out elsewhere). Ask for a
  // sign-in, keeping this device's reviews: the same account picks them up.
  useEffect(() => {
    if (status.errorStatus === 401) onSignedOut();
  }, [status.errorStatus, onSignedOut]);

  async function signOut() {
    // Send anything recorded here first; the local copy is deleted below.
    await sync.sync();
    const { unsynced } = sync.status;
    if (
      unsynced > 0 &&
      !window.confirm(
        `${unsynced} ${unsynced === 1 ? 'review hasn’t' : 'reviews haven’t'} reached the server yet and will be lost if you sign out. Sign out anyway?`,
      )
    ) {
      return;
    }
    // While the session lasts, so the server can forget this device.
    await disableReminders().catch(() => {});
    try {
      await postJson('/auth/sign-out');
    } catch {
      // Offline: the server session expires on its own.
    }
    sync.stop();
    navigate({ name: 'practice' }, { replace: true });
    onSignedOut();
    // After the provider unmounts and closes the database.
    setTimeout(() => void LocalStore.destroy(user.id).catch(() => {}), 0);
  }

  // Resolves only if the account is gone; the server rejects a wrong password.
  async function deleteAccount(password: string) {
    await deleteJson('/auth/account', { password });
    // The server forgot this device's reminders along with the account.
    await disableReminders().catch(() => {});
    sync.stop();
    navigate({ name: 'practice' }, { replace: true });
    onSignedOut();
    setTimeout(() => void LocalStore.destroy(user.id).catch(() => {}), 0);
  }

  const streak = activity?.streaks;
  const [theme, toggleTheme] = useTheme();
  return (
    <div className="app">
      {!studying && (
        <header className="topbar">
          <span className="brand" lang="zh-Hans">
            汉语
          </span>
          <nav className="tabs" aria-label="Sections">
            {TABS.map(({ id, label, glyph }) => (
              <button
                key={id}
                type="button"
                aria-current={tab === id ? 'page' : undefined}
                onClick={() => navigate({ name: id })}
              >
                <span className="glyph" lang="zh-Hans" aria-hidden="true">
                  {glyph}
                </span>
                {label}
                {id === 'progress' && streak && streak.current > 0 && (
                  <span
                    className={`streak ${streak.activeToday ? 'lit' : ''}`}
                    title={
                      streak.activeToday
                        ? `${streak.current}-day streak`
                        : `${streak.current}-day streak: study today to keep it`
                    }
                  >
                    <HourglassIcon />
                    <span className="visually-hidden">Streak: </span>
                    {streak.current}
                  </span>
                )}
              </button>
            ))}
          </nav>
          <div className="topbar-actions">
            {limits && <GradingBudget limits={limits} />}
            {chatLimits && <ConversationBudget limits={chatLimits} />}
            <button
              type="button"
              className="icon-button"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              onClick={toggleTheme}
            >
              <ThemeIcon />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Settings"
              aria-current={tab === 'settings' ? 'page' : undefined}
              title="Settings"
              onClick={() => navigate({ name: 'settings' })}
            >
              <GearIcon />
            </button>
          </div>
        </header>
      )}
      <main>
        {study ? (
          <SessionRunner
            key={`${study.mode}:${study.lead ?? ''}`}
            user={user}
            mode={study.mode}
            lead={study.lead}
            activity={activity}
            onUserChange={onUserChange}
            onExit={() => navigateUp({ name: 'practice' })}
          />
        ) : route.name === 'read' ? (
          <Reading
            user={user}
            passage={route.passage ?? null}
            onUserChange={onUserChange}
          />
        ) : route.name === 'listen' ? (
          <Listening user={user} exercise={route.exercise ?? null} />
        ) : route.name === 'translate' ? (
          <Translate
            user={user}
            exercise={route.exercise ?? null}
            onUserChange={onUserChange}
          />
        ) : route.name === 'components' ? (
          <ComponentLibrary user={user} component={route.component ?? null} />
        ) : route.name === 'converse' ? (
          <Converse
            user={user}
            onUserChange={onUserChange}
            conversation={route.conversation ?? null}
          />
        ) : route.name === 'grammar' ? (
          <Grammar
            user={user}
            passage={route.passage ?? null}
            point={route.point ?? null}
            onUserChange={onUserChange}
          />
        ) : tab === 'progress' ? (
          <Progress user={user} activity={activity} />
        ) : tab === 'settings' ? (
          <Settings
            user={user}
            onUserChange={onUserChange}
            onSignOut={() => void signOut()}
            onDeleteAccount={deleteAccount}
          />
        ) : (
          <Practice
            user={user}
            activity={activity}
            onStudy={(mode, lead) => navigate({ name: 'study', mode, lead })}
            onOpen={(name) => navigate({ name })}
          />
        )}
        <SyncIndicator />
      </main>
    </div>
  );
}

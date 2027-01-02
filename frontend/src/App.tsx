import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes, useLocation, useParams, useSearchParams } from 'react-router-dom'
import ConnectClaudePage from './pages/ConnectClaudePage'
import RequireAuth from './auth/RequireAuth'
import Layout from './components/Layout'
import LoginPage from './pages/LoginPage'
import ResetPasswordPage from './pages/ResetPasswordPage'
import TodayPage from './pages/TodayPage'
import CalendarPage from './pages/CalendarPage'
import ChatPage from './pages/ChatPage'
import MyTodayPage from './pages/MyTodayPage'
import NotesPage from './pages/NotesPage'
import PeoplePage from './pages/PeoplePage'
import PersonPage from './pages/PersonPage'
import SettingsPage from './pages/SettingsPage'
import YouPage from './pages/YouPage'
import MemoryPage from './pages/MemoryPage'
import { ContactPage, PricingPage, RefundsPage } from './pages/PublicPages'
import MeetingPage from './pages/MeetingPage'
import MeetingsPage from './pages/MeetingsPage'
import GoogleConnectedPage from './pages/GoogleConnectedPage'
import AppsPage from './pages/AppsPage'
import ContextPage from './pages/ContextPage'
import NamesPage from './pages/NamesPage'
import SlackConnectedPage from './pages/SlackConnectedPage'
import PlanPage from './pages/PlanPage'
import DocumentsPage from './pages/DocumentsPage'
import SharePage from './pages/SharePage'
import JoinPage from './pages/JoinPage'
import SharedSpacePage from './pages/SharedSpacePage'
import PhoneSpacePage from './pages/PhoneSpacePage'
import HelpPage from './pages/HelpPage'
import AdminPage from './pages/AdminPage'
import AccountDeletionInfoPage from './pages/AccountDeletionInfoPage'
import PublicPrivacyPage from './pages/PublicPrivacyPage'
import LandingPage from './pages/LandingPage'
import LinksPage from './pages/LinksPage'
import RediscoverPage from './pages/RediscoverPage'
import { ChatSessionProvider } from './chat/ChatSessionContext'
import SettingsProvider from './settings/SettingsProvider'
import TermsGate from './legal/TermsGate'
import AppLockGate from './components/AppLockGate'
import TourGate from './components/TourGate'

// The editor is large, so it is fetched the first time a note is opened.
const NotePage = lazy(() => import('./pages/NotePage'))

function RedirectToToday() {
  const { search } = useLocation()
  return <Navigate to={`/today${search}`} replace />
}

// Spaces had chats of their own once; now the one chat is told which space it is about.
function SpaceChat() {
  const { spaceId } = useParams()
  const [search] = useSearchParams()
  return <Navigate to={`/?space=${Number(spaceId) || 0}${search.get('mic') === '1' ? '&mic=1' : ''}`} replace />
}

export default function App() {
  return (
    <Routes>
      {/* The landing page is also what a logged-out visitor sees at "/"; /welcome is the same page, always. */}
      <Route path="/welcome" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      {/* Public, no-auth routes required for Play Store submission: a
          privacy policy URL reachable without signing in (for the store
          listing), and an account-deletion path reachable without the
          app installed (Google Play's account-deletion policy). See each
          page's own comment. */}
      <Route path="/account-deletion" element={<AccountDeletionInfoPage />} />
      <Route path="/pricing" element={<PricingPage />} />
      <Route path="/refunds" element={<RefundsPage />} />
      <Route path="/contact" element={<ContactPage />} />
      <Route path="/privacy" element={<PublicPrivacyPage />} />
      <Route element={<RequireAuth />}>
        {/* Claude sends people here to approve a connection (see pages/ConnectClaudePage.tsx). */}
        <Route path="/connect-claude" element={<ConnectClaudePage />} />
        <Route
          element={
            <SettingsProvider>
              <TermsGate>
                <AppLockGate>
                  <TourGate>
                    <ChatSessionProvider>
                      <Layout />
                    </ChatSessionProvider>
                  </TourGate>
                </AppLockGate>
              </TermsGate>
            </SettingsProvider>
          }
        >
          <Route path="/" element={<ChatPage />} />
          <Route path="/notes" element={<NotesPage />} />
          <Route path="/my-today" element={<MyTodayPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/links" element={<LinksPage />} />
          <Route path="/rediscover" element={<RediscoverPage />} />
          <Route
            path="/note/:noteId"
            element={
              <Suspense fallback={<p className="py-10 text-center text-[0.9375rem] text-text-muted">Loading…</p>}>
                <NotePage />
              </Suspense>
            }
          />
          <Route path="/spaces/:spaceId/chat" element={<SpaceChat />} />
          <Route path="/you" element={<YouPage />} />
          <Route path="/you/memory" element={<MemoryPage />} />
          <Route path="/meetings" element={<MeetingsPage />} />
          <Route path="/meetings/:meetingId" element={<MeetingPage />} />
          <Route path="/you/context" element={<ContextPage />} />
          <Route path="/you/names" element={<NamesPage />} />
          <Route path="/apps" element={<AppsPage />} />
          <Route path="/slack-connected" element={<SlackConnectedPage />} />
          <Route path="/you/plan" element={<PlanPage />} />
          <Route path="/documents" element={<DocumentsPage />} />
          <Route path="/share" element={<SharePage />} />
          <Route path="/people" element={<PeoplePage />} />
          <Route path="/people/:personId" element={<PersonPage />} />
          <Route path="/today" element={<TodayPage />} />
          {/* Tasks and Lists became views inside Today and Spaces; old links (and ?open=<id>) still land. */}
          <Route path="/tasks" element={<RedirectToToday />} />
          <Route path="/lists" element={<RedirectToToday />} />
          <Route path="/lists/:listId" element={<RedirectToToday />} />
          <Route path="/digest" element={<Navigate to="/today" replace />} />
          <Route path="/settings/:section?" element={<SettingsPage />} />
          <Route path="/google-connected" element={<GoogleConnectedPage />} />
          <Route path="/join" element={<JoinPage />} />
          <Route path="/phone-spaces/:id" element={<PhoneSpacePage />} />
          <Route path="/shared/:spaceId" element={<SharedSpacePage />} />
          <Route path="/help" element={<HelpPage />} />
          <Route path="/admin" element={<AdminPage />} />
        </Route>
      </Route>
    </Routes>
  )
}

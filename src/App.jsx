import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { NotificationProvider } from './context/NotificationContext';
import { ThemeProvider } from './context/ThemeContext';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import ScrollToTop from './components/ScrollToTop';
import AuthModal from './components/AuthModal';
import BookingReceiptModal from './components/BookingReceiptModal';
import MobileBottomNav from './components/MobileBottomNav';
import OfflineBanner from './components/OfflineBanner';
import ProtectedRoute from './components/ProtectedRoute';
import Home from './pages/Home';
import ExploreHotels from './pages/ExploreHotels';
import AboutUs from './pages/AboutUs';
import Contact from './pages/Contact';
import CustomerDashboard from './pages/dashboard/CustomerDashboard';
import ManagerDashboard from './pages/manager/ManagerDashboard';
import AdminDashboard from './pages/admin/AdminDashboard';

// Hotel Microsite Layout & Pages
import HotelLayout from './pages/hotel/HotelLayout';
import HotelOverview from './pages/hotel/HotelOverview';
import HotelRooms from './pages/hotel/HotelRooms';
import HotelGallery from './pages/hotel/HotelGallery';
import HotelBookingWizard from './pages/hotel/HotelBookingWizard';
import SignIn from './pages/SignIn';
import ResetPassword from './pages/ResetPassword';
import ErrorBoundary from './components/ErrorBoundary';

function MainLayout() {
  return (
    <>
      <Navbar />
      <main>
        <Outlet />
      </main>
      <Footer />
    </>
  );
}

function BookingRedirect() {
  const { slug } = useParams();
  return <Navigate to={`/hotels/${slug}/book`} replace />;
}

function OpenAuthHandler() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { openAuth } = useAuth();

  useEffect(() => {
    if (searchParams.get('openAuth') === 'true') {
      const mode = searchParams.get('mode') || 'signin';
      const type = searchParams.get('type') || 'customer';
      openAuth(mode, type);
      const next = new URLSearchParams(searchParams);
      next.delete('openAuth');
      next.delete('mode');
      next.delete('type');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, openAuth, setSearchParams]);

  return null;
}

function RecoveryRedirectHandler() {
  const { isPasswordRecovery, recoveryUrlError } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if ((isPasswordRecovery || recoveryUrlError) && location.pathname !== '/reset-password') {
      navigate('/reset-password', { replace: true });
    }
  }, [isPasswordRecovery, recoveryUrlError, location.pathname, navigate]);

  return null;
}

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <NotificationProvider>
          <ScrollToTop />
          <OpenAuthHandler />
          <RecoveryRedirectHandler />
          <AuthModal />
          <BookingReceiptModal />
          <OfflineBanner />
          <MobileBottomNav />
          <Routes>
            {/* Main Website Pages */}
            <Route element={<MainLayout />}>
              <Route path="/" element={<Home />} />
              <Route path="/explore" element={<ExploreHotels />} />
              <Route path="/hotels" element={<Navigate to="/explore" replace />} />
              <Route path="/about" element={<AboutUs />} />
              <Route path="/contact" element={<Contact />} />
            </Route>

            {/* Dedicated Dynamic Hotel Microsite */}
            <Route path="/hotels/:slug" element={<HotelLayout />}>
              <Route index element={<HotelOverview />} />
              <Route path="rooms" element={<HotelRooms />} />
              <Route path="gallery" element={<HotelGallery />} />
              <Route
                path="book"
                element={
                  <ErrorBoundary>
                    <HotelBookingWizard />
                  </ErrorBoundary>
                }
              />
            </Route>

            {/* Customer Dashboard (strictly role === 'customer') */}
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute allowedRoles={['customer']}>
                  <CustomerDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/dashboard/:tab"
              element={
                <ProtectedRoute allowedRoles={['customer']}>
                  <CustomerDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/customer/dashboard"
              element={
                <ProtectedRoute allowedRoles={['customer']}>
                  <CustomerDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/customer/dashboard/:tab"
              element={
                <ProtectedRoute allowedRoles={['customer']}>
                  <CustomerDashboard />
                </ProtectedRoute>
              }
            />

            {/* Hotel Manager Portal (strictly role === 'hotel_manager' or 'manager') */}
            <Route
              path="/manager"
              element={
                <ProtectedRoute allowedRoles={['hotel_manager', 'manager']}>
                  <ManagerDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/manager/:tab"
              element={
                <ProtectedRoute allowedRoles={['hotel_manager', 'manager']}>
                  <ManagerDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/manager/dashboard"
              element={
                <ProtectedRoute allowedRoles={['hotel_manager', 'manager']}>
                  <ManagerDashboard />
                </ProtectedRoute>
              }
            />

            {/* Production Administrator Portal (strictly role === 'admin') */}
            <Route
              path="/admin"
              element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/dashboard"
              element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/dashboard/:tab"
              element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/users"
              element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/hotels"
              element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/applications"
              element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/bookings"
              element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/payments"
              element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/settings"
              element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/:tab"
              element={
                <ProtectedRoute allowedRoles={['admin']}>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />

            {/* Alias Route */}
            <Route path="/booking/:slug" element={<BookingRedirect />} />

            {/* Dedicated Authentication Pages */}
            <Route path="/signin" element={<SignIn defaultMode="signin" />} />
            <Route path="/login" element={<Navigate to="/signin" replace />} />
            <Route path="/register" element={<SignIn defaultMode="signup" />} />
            <Route path="/signup" element={<Navigate to="/register" replace />} />
            <Route path="/reset-password" element={<ResetPassword />} />

            {/* Fallback routes */}
            <Route path="/auth/*" element={<Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </NotificationProvider>
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}

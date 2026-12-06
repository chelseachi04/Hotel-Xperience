import { useState, useEffect } from 'react';
import { LayoutDashboard } from 'lucide-react';
import { NavLink, Link, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import NotificationBell from './NotificationBell';
import HotelApplicationModal from './HotelApplicationModal';
import ThemeToggle from './ThemeToggle';
import logoImg from '../assets/logo.jpg';
import './Navbar.css';

const navLinks = [
  { label: 'Home', path: '/' },
  { label: 'Explore Hotels', path: '/explore', altPaths: ['/hotels'] },
  { label: 'About Us', path: '/about' },
  { label: 'Contact', path: '/contact' },
];

export default function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [isListModalOpen, setIsListModalOpen] = useState(false);
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { openAuth, isAuthenticated, currentUser, signOut, userRole } = useAuth();

  useEffect(() => {
    if (searchParams.get('openApplication') === 'true') {
      setIsListModalOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('openApplication');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const isLinkActive = (item) => {
    if (item.path === '/') {
      return location.pathname === '/';
    }
    if (location.pathname.startsWith(item.path)) {
      return true;
    }
    if (item.altPaths && item.altPaths.some((p) => location.pathname.startsWith(p))) {
      return true;
    }
    return false;
  };

  const dashboardPath =
    userRole === 'customer'
      ? '/dashboard'
      : (userRole === 'hotel_manager' || userRole === 'manager')
      ? '/manager/dashboard'
      : userRole === 'admin'
      ? '/admin/dashboard'
      : '/dashboard';

  return (
    <>
      <header className={`navbar ${scrolled ? 'navbar--scrolled' : ''}`} id="home">
        <div className="navbar__inner container">
          {/* Brand */}
          <Link to="/" className="navbar__brand">
            <img src={logoImg} alt="HOTEL XPERIENCE" className="navbar__logo-img" />
            <span className="navbar__wordmark">HOTEL XPERIENCE</span>
          </Link>

          {/* Desktop & Tablet Nav */}
          <nav className="navbar__nav" aria-label="Main navigation">
            {navLinks.map((link) => {
              const active = isLinkActive(link);
              return (
                <NavLink
                  key={link.label}
                  to={link.path}
                  className={`navbar__link ${active ? 'navbar__link--active' : ''}`}
                >
                  {link.label}
                </NavLink>
              );
            })}
          </nav>

          {/* Desktop & Tablet Actions */}
          <div className="navbar__actions">
            <button
              type="button"
              className="navbar__list-hotel-btn"
              onClick={() => setIsListModalOpen(true)}
            >
              List Your Hotel
            </button>
            <ThemeToggle />
            <NotificationBell />
            {isAuthenticated && currentUser ? (
              <>
                <Link to={dashboardPath} className="navbar__dashboard-link" title="Go to Dashboard">
                  <LayoutDashboard size={15} />
                  <span>Dashboard</span>
                </Link>
                <button
                  type="button"
                  className="navbar__user-avatar"
                  onClick={signOut}
                  title={`Sign out (${currentUser.fullName})`}
                >
                  <span className="navbar__avatar-initials">{currentUser.initials}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="navbar__signin"
                onClick={() => openAuth('signin')}
              >
                Sign In
              </button>
            )}
          </div>

          {/* Mobile Compact Controls (No Hamburger Menu) */}
          <div className="navbar__mobile-toggle-group">
            <ThemeToggle />
            <NotificationBell />
          </div>
        </div>
      </header>

      {/* Hotel Application Modal */}
      <HotelApplicationModal
        isOpen={isListModalOpen}
        onClose={() => setIsListModalOpen(false)}
      />
    </>
  );
}

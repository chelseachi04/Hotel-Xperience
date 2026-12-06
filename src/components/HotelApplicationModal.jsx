import { useState, useEffect, useRef } from 'react';
import { X, CheckCircle2, Loader2, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { applicationService, VALID_HOTEL_CATEGORIES } from '../services/applicationService';
import './HotelApplicationModal.css';

const ABRAKA_ZONES = [
  'Along River Ethiope',
  'DELSU Site 1',
  'DELSU Site 2',
  'DELSU Site 3',
  'Abraka Turf / Country Club',
  'Abraka Town Center',
  'Old Abraka Road',
];

const CATEGORY_OPTIONS = [
  { value: 'Hotel', label: 'Hotel' },
  { value: 'Resort', label: 'Resort' },
  { value: 'Boutique', label: 'Boutique' },
  { value: 'Eco-Lodge', label: 'Eco-Lodge' },
  { value: 'Apartment', label: 'Apartment' },
  { value: 'Luxury', label: 'Luxury' },
  { value: 'Standard', label: 'Standard' },
];

const AMENITY_OPTIONS = [
  { id: 'generator', label: '24/7 Generator' },
  { id: 'pool', label: 'Swimming Pool' },
  { id: 'guard', label: 'Uniformed Guard' },
  { id: 'wifi', label: 'Free Wi-Fi' },
  { id: 'restaurant', label: 'Restaurant / Bar' },
  { id: 'river_access', label: 'Ethiope River Access' },
];

export default function HotelApplicationModal({ isOpen, onClose }) {
  const { currentUser, isAuthenticated, openAuth } = useAuth();
  const submitLockRef = useRef(false);

  const [formData, setFormData] = useState({
    name: '',
    area: '',
    address: '',
    category: '',
    totalRooms: '',
    startingRate: '',
    description: '',
    ownerName: '',
    contactPhone: '',
    amenities: [],
  });

  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState('');
  const [submittedApp, setSubmittedApp] = useState(null);

  // Sync authenticated user contact info if available
  useEffect(() => {
    if (currentUser) {
      setFormData((prev) => ({
        ...prev,
        ownerName: prev.ownerName || currentUser.fullName || '',
        contactPhone: prev.contactPhone || currentUser.phone || '',
      }));
    }
  }, [currentUser]);

  if (!isOpen) return null;

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
    if (errors[name]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
    }
  };

  const handleAmenityToggle = (label) => {
    setFormData((prev) => {
      const exists = prev.amenities.includes(label);
      return {
        ...prev,
        amenities: exists
          ? prev.amenities.filter((item) => item !== label)
          : [...prev.amenities, label],
      };
    });
  };

  const validate = () => {
    const errs = {};
    if (!formData.name.trim()) errs.name = 'Official hotel / lodge name is required';
    if (!formData.area || formData.area === 'Select Property Location') {
      errs.area = 'Please select property area / location';
    }
    if (!formData.address.trim()) {
      errs.address = 'Property street address is required';
    }
    if (!formData.category || !VALID_HOTEL_CATEGORIES.includes(formData.category)) {
      errs.category = 'Please select a valid hotel category';
    }
    const roomsNum = Number(String(formData.totalRooms).trim());
    if (!String(formData.totalRooms).trim() || !Number.isInteger(roomsNum) || roomsNum < 1) {
      errs.totalRooms = 'Enter a whole number of 1 or more rooms';
    }
    const rawRate = String(formData.startingRate || '').replace(/,/g, '').trim();
    if (rawRate !== '') {
      const rateNum = Number(rawRate.replace(/[^0-9.]/g, ''));
      if (!Number.isFinite(rateNum) || rateNum <= 0) {
        errs.startingRate = 'Enter a valid positive nightly rate or leave blank';
      }
    }
    if (!formData.ownerName.trim()) errs.ownerName = 'Manager / contact person is required';
    if (!formData.contactPhone.trim()) errs.contactPhone = 'Manager WhatsApp / phone number is required';

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting || submitLockRef.current) return;
    setSubmissionError('');

    if (!isAuthenticated || !currentUser) {
      setSubmissionError('Please sign in with a verified account before submitting a hotel application.');
      return;
    }

    if (!validate()) return;

    submitLockRef.current = true;
    setIsSubmitting(true);
    try {
      const payload = {
        name: formData.name.trim(),
        area: formData.area.trim(),
        address: formData.address.trim(),
        category: formData.category.trim(),
        totalRooms: formData.totalRooms.trim(),
        startingRate: formData.startingRate.trim(),
        description: formData.description.trim() || null,
        ownerName: formData.ownerName.trim(),
        contactPhone: formData.contactPhone.trim(),
        facilities: formData.amenities,
      };

      const result = await applicationService.submitApplicationAsync(payload);
      setSubmittedApp(result);
    } catch (err) {
      console.error('Submission failed:', err);
      setSubmissionError(err.message || 'Submission could not be completed. Please try again.');
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleResetAndClose = () => {
    setSubmittedApp(null);
    setSubmissionError('');
    setErrors({});
    setFormData({
      name: '',
      area: '',
      address: '',
      category: '',
      totalRooms: '',
      startingRate: '',
      description: '',
      ownerName: currentUser?.fullName || '',
      contactPhone: currentUser?.phone || '',
      amenities: [],
    });
    onClose();
  };

  return (
    <div className="init-modal-overlay" role="dialog" aria-modal="true" onClick={handleResetAndClose}>
      <div className="init-modal-card" onClick={(e) => e.stopPropagation()}>
        {/* Modal Header */}
        <div className="init-modal-header">
          <div className="init-modal-header__left">
            <span className="init-modal-step">STEP 1 OF 2</span>
            <h2 className="init-modal-title">Manager Initial Registration</h2>
          </div>

          <div className="init-modal-header__right">
            <span className="init-modal-badge">
              <span className="init-modal-badge__dot"></span>
              Takes 90 seconds
            </span>
            <button
              type="button"
              className="init-modal-close-btn"
              onClick={handleResetAndClose}
              aria-label="Close dialog"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Modal Content */}
        {!isAuthenticated || !currentUser ? (
          <div className="init-modal-success">
            <div className="init-modal-success__icon" style={{ background: '#fef3c7', color: '#b45309' }}>
              <Lock size={40} strokeWidth={1.75} />
            </div>
            <h3 className="init-modal-success__title">Account Verification Required</h3>
            <p className="init-modal-success__subtitle">
              To protect property ownership, you must sign in with an authenticated HOTEL XPERIENCE account (or register and verify your email) before submitting a hotel application.
            </p>
            <div className="init-auth-actions">
              <button
                type="button"
                className="init-modal-submit-btn"
                onClick={() => {
                  onClose();
                  openAuth('signin', 'hotel_manager');
                }}
              >
                SIGN IN TO APPLY
              </button>
              <button
                type="button"
                className="init-modal-secondary-btn"
                onClick={() => {
                  onClose();
                  openAuth('signup', 'hotel_manager');
                }}
              >
                CREATE PARTNER ACCOUNT
              </button>
            </div>
          </div>
        ) : submittedApp ? (
          <div className="init-modal-success">
            <div className="init-modal-success__icon">
              <CheckCircle2 size={52} strokeWidth={1.75} />
            </div>
            <h3 className="init-modal-success__title">Application Submitted Successfully!</h3>
            <p className="init-modal-success__subtitle">
              Your property has been received into the HOTEL XPERIENCE review queue.
            </p>

            <div className="init-modal-success__card">
              <div className="init-modal-success__ref">
                <span className="init-modal-success__label">REFERENCE NUMBER</span>
                <strong>{submittedApp.referenceNumber || submittedApp.id}</strong>
              </div>
              <div className="init-modal-success__grid">
                <div>
                  <span className="init-modal-success__label">PROPERTY</span>
                  <p>{submittedApp.name}</p>
                </div>
                <div>
                  <span className="init-modal-success__label">ZONE</span>
                  <p>{submittedApp.area}</p>
                </div>
                <div>
                  <span className="init-modal-success__label">MANAGER</span>
                  <p>{submittedApp.ownerName}</p>
                </div>
                <div>
                  <span className="init-modal-success__label">PHONE</span>
                  <p>{submittedApp.contactPhone}</p>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="init-modal-submit-btn"
              onClick={handleResetAndClose}
            >
              DONE & RETURN
            </button>
          </div>
        ) : (
          <form className="init-modal-form" onSubmit={handleSubmit} noValidate>
            {submissionError && (
              <div className="init-modal-error-banner">
                {submissionError}
              </div>
            )}

            {/* Field 1: Official Hotel / Lodge Name */}
            <div className="init-form-group">
              <label className="init-form-label">
                Official Hotel / Lodge Name <span className="init-req">*</span>
              </label>
              <input
                type="text"
                name="name"
                className={`init-form-input ${errors.name ? 'init-form-input--error' : ''}`}
                placeholder="e.g. Riverbank Palace Suites"
                value={formData.name}
                onChange={handleInputChange}
                required
              />
              {errors.name && <span className="init-form-error">{errors.name}</span>}
            </div>

            {/* Row 1: Abraka Zone & Accommodation Type */}
            <div className="init-form-row">
              <div className="init-form-group">
                <label className="init-form-label">
                  Abraka Zone / Location <span className="init-req">*</span>
                </label>
                <div className="init-select-wrap">
                  <select
                    name="area"
                    className={`init-form-select ${errors.area ? 'init-form-select--error' : ''}`}
                    value={formData.area}
                    onChange={handleInputChange}
                    required
                  >
                    <option value="" disabled>Select Property Location</option>
                    {ABRAKA_ZONES.map((zone) => (
                      <option key={zone} value={zone}>{zone}</option>
                    ))}
                  </select>
                </div>
                {errors.area && <span className="init-form-error">{errors.area}</span>}
              </div>

              <div className="init-form-group">
                <label className="init-form-label">
                  Hotel Category <span className="init-req">*</span>
                </label>
                <div className="init-select-wrap">
                  <select
                    name="category"
                    className={`init-form-select ${errors.category ? 'init-form-select--error' : ''}`}
                    value={formData.category}
                    onChange={handleInputChange}
                    required
                  >
                    <option value="" disabled>Select Hotel Category</option>
                    {CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>
                {errors.category && <span className="init-form-error">{errors.category}</span>}
              </div>
            </div>

            {/* Street Address */}
            <div className="init-form-group">
              <label className="init-form-label">
                Property Street Address <span className="init-req">*</span>
              </label>
              <input
                type="text"
                name="address"
                className={`init-form-input ${errors.address ? 'init-form-input--error' : ''}`}
                placeholder="e.g. 14 Old Sapele-Agbor Road, Abraka"
                value={formData.address}
                onChange={handleInputChange}
                required
              />
              {errors.address && <span className="init-form-error">{errors.address}</span>}
            </div>

            {/* Row 2: Total Rooms Available & Optional Starting Rate */}
            <div className="init-form-row">
              <div className="init-form-group">
                <label className="init-form-label">
                  Total Rooms Available <span className="init-req">*</span>
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  name="totalRooms"
                  className={`init-form-input ${errors.totalRooms ? 'init-form-input--error' : ''}`}
                  placeholder="e.g. 16"
                  value={formData.totalRooms}
                  onChange={handleInputChange}
                  required
                />
                {errors.totalRooms && <span className="init-form-error">{errors.totalRooms}</span>}
              </div>

              <div className="init-form-group">
                <label className="init-form-label">
                  Indicative Starting Rate (₦ / Night, Optional)
                </label>
                <input
                  type="text"
                  name="startingRate"
                  className={`init-form-input ${errors.startingRate ? 'init-form-input--error' : ''}`}
                  placeholder="Optional — set room rates after approval"
                  value={formData.startingRate}
                  onChange={handleInputChange}
                />
                {errors.startingRate && <span className="init-form-error">{errors.startingRate}</span>}
              </div>
            </div>

            {/* Property Description (Optional) */}
            <div className="init-form-group">
              <label className="init-form-label">
                Brief Property Description (Optional)
              </label>
              <textarea
                name="description"
                rows={2}
                className="init-form-input init-form-textarea"
                placeholder="Describe your property setting, style, and guest experience (optional)"
                value={formData.description}
                onChange={handleInputChange}
              />
            </div>

            {/* Row 3: Manager / Contact Person & Manager WhatsApp Phone */}
            <div className="init-form-row">
              <div className="init-form-group">
                <label className="init-form-label">
                  Manager / Contact Person <span className="init-req">*</span>
                </label>
                <input
                  type="text"
                  name="ownerName"
                  className={`init-form-input ${errors.ownerName ? 'init-form-input--error' : ''}`}
                  placeholder="e.g. Mr. Jerry Osagie"
                  value={formData.ownerName}
                  onChange={handleInputChange}
                  required
                />
                {errors.ownerName && <span className="init-form-error">{errors.ownerName}</span>}
              </div>

              <div className="init-form-group">
                <label className="init-form-label">
                  Manager WhatsApp Phone <span className="init-req">*</span>
                </label>
                <input
                  type="tel"
                  name="contactPhone"
                  className={`init-form-input ${errors.contactPhone ? 'init-form-input--error' : ''}`}
                  placeholder="0803 000 0000"
                  value={formData.contactPhone}
                  onChange={handleInputChange}
                  required
                />
                {errors.contactPhone && <span className="init-form-error">{errors.contactPhone}</span>}
              </div>
            </div>

            {/* Amenities Section */}
            <div className="init-amenities-section">
              <label className="init-amenities-heading">
                AMENITIES ONSITE (TAP ALL THAT APPLY)
              </label>

              <div className="init-amenities-grid">
                {AMENITY_OPTIONS.map((item) => {
                  const isChecked = formData.amenities.includes(item.label);
                  return (
                    <label
                      key={item.id}
                      className={`init-amenity-card ${isChecked ? 'init-amenity-card--checked' : ''}`}
                    >
                      <input
                        type="checkbox"
                        className="init-amenity-checkbox"
                        checked={isChecked}
                        onChange={() => handleAmenityToggle(item.label)}
                      />
                      <span className="init-amenity-label">{item.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Action Button: Immediately below amenities grid */}
            <button
              type="submit"
              className="init-modal-submit-btn"
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={18} className="init-spin-icon" />
                  SUBMITTING APPLICATION...
                </>
              ) : (
                'SUBMIT HOTEL APPLICATION'
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

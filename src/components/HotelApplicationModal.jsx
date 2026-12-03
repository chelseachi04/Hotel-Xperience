import { useState, useEffect } from 'react';
import { X, CheckCircle2, Loader2, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { applicationService } from '../services/applicationService';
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

const ACCOMMODATION_TYPES = [
  'Standard Hotel / Lodge',
  'Luxury Resort',
  'Boutique Lodge',
  'Student Executive Apartment',
  'Guest House',
];

const AMENITY_OPTIONS = [
  { id: 'generator', label: '24/7 Generator', defaultChecked: true },
  { id: 'pool', label: 'Swimming Pool', defaultChecked: false },
  { id: 'guard', label: 'Uniformed Guard', defaultChecked: true },
  { id: 'wifi', label: 'Free Wi-Fi', defaultChecked: false },
  { id: 'restaurant', label: 'Restaurant / Bar', defaultChecked: true },
  { id: 'river_access', label: 'Ethiope River Access', defaultChecked: false },
];

export default function HotelApplicationModal({ isOpen, onClose }) {
  const { currentUser } = useAuth();

  const [formData, setFormData] = useState({
    name: '',
    area: '',
    category: 'Standard Hotel / Lodge',
    totalRooms: '',
    startingRate: '',
    ownerName: '',
    contactPhone: '',
    amenities: ['24/7 Generator', 'Uniformed Guard', 'Restaurant / Bar'],
  });

  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState('');
  const [submittedApp, setSubmittedApp] = useState(null);

  // Sync authenticated user info if available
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
      errs.area = 'Please select property location';
    }
    if (!formData.category) errs.category = 'Please select accommodation type';
    if (!String(formData.totalRooms).trim()) errs.totalRooms = 'Total rooms available is required';
    if (!String(formData.startingRate).trim()) errs.startingRate = 'Base room rate is required';
    if (!formData.ownerName.trim()) errs.ownerName = 'Manager / contact person is required';
    if (!formData.contactPhone.trim()) errs.contactPhone = 'Manager WhatsApp phone is required';

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmissionError('');

    if (!validate()) return;

    setIsSubmitting(true);
    try {
      const payload = {
        name: formData.name.trim(),
        area: formData.area.trim(),
        category: formData.category.trim(),
        totalRooms: formData.totalRooms,
        startingRate: formData.startingRate,
        ownerName: formData.ownerName.trim(),
        contactPhone: formData.contactPhone.trim(),
        facilities: formData.amenities,
      };

      const result = await applicationService.submitApplicationAsync(payload, currentUser);
      setSubmittedApp(result);
    } catch (err) {
      console.error('Submission failed:', err);
      setSubmissionError(err.message || 'Submission could not be completed. Please try again.');
    } finally {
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
      category: 'Standard Hotel / Lodge',
      totalRooms: '',
      startingRate: '',
      ownerName: currentUser?.fullName || '',
      contactPhone: currentUser?.phone || '',
      amenities: ['24/7 Generator', 'Uniformed Guard', 'Restaurant / Bar'],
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
        {submittedApp ? (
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
                  Accommodation Type <span className="init-req">*</span>
                </label>
                <div className="init-select-wrap">
                  <select
                    name="category"
                    className={`init-form-select ${errors.category ? 'init-form-select--error' : ''}`}
                    value={formData.category}
                    onChange={handleInputChange}
                    required
                  >
                    {ACCOMMODATION_TYPES.map((type) => (
                      <option key={type} value={type}>{type}</option>
                    ))}
                  </select>
                </div>
                {errors.category && <span className="init-form-error">{errors.category}</span>}
              </div>
            </div>

            {/* Row 2: Total Rooms Available & Base Room Rate */}
            <div className="init-form-row">
              <div className="init-form-group">
                <label className="init-form-label">
                  Total Rooms Available <span className="init-req">*</span>
                </label>
                <input
                  type="text"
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
                  Base Room Rate (₦ / Night) <span className="init-req">*</span>
                </label>
                <input
                  type="text"
                  name="startingRate"
                  className={`init-form-input ${errors.startingRate ? 'init-form-input--error' : ''}`}
                  placeholder="e.g. ₦35,000"
                  value={formData.startingRate}
                  onChange={handleInputChange}
                  required
                />
                {errors.startingRate && <span className="init-form-error">{errors.startingRate}</span>}
              </div>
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

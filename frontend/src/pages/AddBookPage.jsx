import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Gift,
  ImagePlus,
  IndianRupee,
  Loader2,
  MapPin,
  Trash2,
} from 'lucide-react';
import StudentHeader from '../components/StudentHeader.jsx';
import Alert from '../components/Alert.jsx';
import { FieldError } from '../components/AuthLayout.jsx';
import { api, getPrivateDocumentUrl } from '../lib/api.js';
import { formatBytes } from '../lib/routing.js';

const GENRES = [
  'Fiction',
  'Non-Fiction',
  'Science',
  'Technology',
  'Programming',
  'Mathematics',
  'Engineering',
  'Business',
  'Biography',
  'Self-Help',
  'Other',
];

const CONDITIONS = ['New', 'Like New', 'Good', 'Fair', 'Acceptable'];
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_EXTS = ['.jpg', '.jpeg', '.png'];
const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/png'];

export default function AddBookPage() {
  const { id } = useParams();
  const isEditing = Boolean(id);
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [loadingBook, setLoadingBook] = useState(isEditing);
  const [form, setForm] = useState({
    title: '',
    genre: '',
    condition: '',
    sharingType: 'FREE',
    rentalPrice: '',
    rentalDurationDays: '',
    description: '',
    availableQuantity: '1',
    pickupLocation: '',
  });
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState('');
  const [existingCoverUrl, setExistingCoverUrl] = useState('');
  const [removeCover, setRemoveCover] = useState(false);

  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Clean up object URLs on unmount/change
  useEffect(() => {
    if (!coverFile) {
      setCoverPreviewUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(coverFile);
    setCoverPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [coverFile]);

  useEffect(() => {
    if (!isEditing) return undefined;
    let active = true;

    async function loadExisting() {
      try {
        const res = await api.getBook(id);
        if (!active) return;
        const b = res.book;
        setForm({
          title: b.title || '',
          genre: b.genre || '',
          condition: b.condition || '',
          sharingType: b.sharingType || 'FREE',
          rentalPrice: b.sharingType === 'RENT' ? String(Number(b.rentalPrice)) : '',
          rentalDurationDays: b.sharingType === 'RENT' ? String(b.rentalDurationDays || '') : '',
          description: b.description || '',
          availableQuantity: String(b.availableQuantity || 1),
          pickupLocation: b.pickupLocation || '',
        });
        if (b.coverUrl) {
          setExistingCoverUrl(getPrivateDocumentUrl(b.coverUrl));
        }
      } catch (err) {
        if (active) setFormError(err.message);
      } finally {
        if (active) setLoadingBook(false);
      }
    }

    loadExisting();
    return () => {
      active = false;
    };
  }, [id, isEditing]);

  const rentalSummary = useMemo(() => {
    if (form.sharingType === 'FREE') {
      return 'Available for free borrowing.';
    }
    const priceNum = Number(form.rentalPrice);
    const daysNum = Number.parseInt(form.rentalDurationDays, 10);
    if (Number.isFinite(priceNum) && priceNum > 0 && Number.isInteger(daysNum) && daysNum > 0) {
      const formattedPrice = Number.isInteger(priceNum) ? priceNum : priceNum.toFixed(2);
      return `₹${formattedPrice} for ${daysNum} ${daysNum === 1 ? 'day' : 'days'}.`;
    }
    return 'Enter a positive rental price and duration to preview your rental summary.';
  }, [form.sharingType, form.rentalPrice, form.rentalDurationDays]);

  function handleChange(e) {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => ({ ...prev, [name]: undefined }));
    setFormError('');
  }

  function handleSharingTypeSelect(nextType) {
    setForm((prev) => ({
      ...prev,
      sharingType: nextType,
      rentalPrice: nextType === 'FREE' ? '0' : prev.rentalPrice === '0' ? '' : prev.rentalPrice,
      rentalDurationDays: nextType === 'FREE' ? '' : prev.rentalDurationDays,
    }));
    setErrors((prev) => ({
      ...prev,
      sharingType: undefined,
      rentalPrice: undefined,
      rentalDurationDays: undefined,
    }));
    setFormError('');
  }

  function handleCoverPick(file) {
    setErrors((prev) => ({ ...prev, coverImage: undefined }));
    if (!file) return;

    const ext = `.${file.name.split('.').pop()?.toLowerCase() || ''}`;
    if (!ALLOWED_IMAGE_EXTS.includes(ext) && !ALLOWED_IMAGE_MIMES.includes(file.type)) {
      setErrors((prev) => ({
        ...prev,
        coverImage: 'Only JPG, JPEG, and PNG images are allowed for book covers.',
      }));
      return;
    }

    if (file.size > MAX_COVER_BYTES) {
      setErrors((prev) => ({
        ...prev,
        coverImage: 'Book cover image must not exceed 5 MB.',
      }));
      return;
    }

    setCoverFile(file);
    setRemoveCover(false);
  }

  function validateForm() {
    const next = {};

    if (!form.title.trim() || form.title.trim().length < 2) {
      next.title = 'Book title is required (at least 2 characters).';
    }
    if (!GENRES.includes(form.genre)) {
      next.genre = 'Please select a genre.';
    }
    if (!CONDITIONS.includes(form.condition)) {
      next.condition = 'Please select the book condition.';
    }

    if (form.sharingType === 'RENT') {
      const priceRaw = String(form.rentalPrice || '').trim();
      const priceNum = Number(priceRaw);
      if (!priceRaw || !/^\d+(?:\.\d{1,2})?$/.test(priceRaw) || !Number.isFinite(priceNum) || priceNum <= 0) {
        next.rentalPrice = 'Enter a valid rental price greater than ₹0.';
      }

      const durRaw = String(form.rentalDurationDays || '').trim();
      const durNum = Number.parseInt(durRaw, 10);
      if (!durRaw || !/^\d+$/.test(durRaw) || !Number.isInteger(durNum) || durNum <= 0) {
        next.rentalDurationDays = 'Enter a positive whole number of days.';
      } else if (durNum > 365) {
        next.rentalDurationDays = 'Rental duration cannot exceed 365 days.';
      }
    }

    const qtyRaw = String(form.availableQuantity || '').trim();
    const qtyNum = Number(qtyRaw);
    if (!qtyRaw || !/^\d+$/.test(qtyRaw) || !Number.isInteger(qtyNum) || qtyNum < 1) {
      next.availableQuantity = 'Quantity must be a whole number of at least 1.';
    }

    if (!form.pickupLocation.trim() || form.pickupLocation.trim().length < 2) {
      next.pickupLocation = 'Campus pickup location is required.';
    }

    return next;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError('');
    setSuccessMessage('');

    const validationErrors = validateForm();
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      setFormError('Please fix the highlighted fields before submitting.');
      const firstKey = Object.keys(validationErrors)[0];
      document.getElementById(firstKey)?.focus();
      return;
    }

    const formData = new FormData();
    formData.append('title', form.title.trim());
    formData.append('genre', form.genre);
    formData.append('condition', form.condition);
    formData.append('sharingType', form.sharingType);
    formData.append('rentalPrice', form.sharingType === 'FREE' ? '0' : String(form.rentalPrice).trim());
    if (form.sharingType === 'RENT') {
      formData.append('rentalDurationDays', String(form.rentalDurationDays).trim());
    }
    formData.append('description', form.description.trim());
    formData.append('availableQuantity', String(form.availableQuantity).trim() || '1');
    formData.append('pickupLocation', form.pickupLocation.trim());
    if (coverFile) {
      formData.append('coverImage', coverFile);
    }
    if (isEditing && removeCover && !coverFile) {
      formData.append('removeCover', 'true');
    }

    setSubmitting(true);
    try {
      if (isEditing) {
        await api.updateBook(id, formData);
      } else {
        await api.createBook(formData);
      }
      setSuccessMessage(
        isEditing
          ? 'Book listing updated! Redirecting to your listings…'
          : 'Book uploaded successfully! Redirecting to your listings…'
      );
      setTimeout(() => {
        navigate('/books/my-listings', {
          replace: true,
          state: {
            flashSuccess: isEditing
              ? 'Your book listing was updated successfully.'
              : `"${form.title.trim()}" is now listed on BookBridge!`,
          },
        });
      }, 650);
    } catch (err) {
      if (err.fieldErrors) setErrors(err.fieldErrors);
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const shownPreview = coverPreviewUrl || (!removeCover ? existingCoverUrl : '');

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <StudentHeader />

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 animate-fade-up">
        <div className="mb-6 flex items-center justify-between gap-4">
          <div>
            <Link
              to="/books/my-listings"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800 mb-2"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to My Book Listings
            </Link>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              {isEditing ? 'Edit Book Listing' : 'Add a Book to BookBridge'}
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Share a textbook for free or list it for paid rental with fellow verified ANITS students.
            </p>
          </div>
        </div>

        {loadingBook ? (
          <div className="bg-white rounded-2xl border border-slate-200 py-16 flex items-center justify-center gap-2 text-sm text-slate-600">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-600" aria-hidden="true" />
            Loading book details…
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            method="POST"
            noValidate
            className="bg-white rounded-2xl border border-slate-200/90 shadow-xl shadow-slate-900/[0.03] p-6 sm:p-8 space-y-6"
          >
            {formError && <Alert variant="error">{formError}</Alert>}
            {successMessage && <Alert variant="success">{successMessage}</Alert>}

            {/* Section 1: Core Details */}
            <section className="space-y-4">
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                Book Details
              </h2>

              <div>
                <label htmlFor="title" className="block text-sm font-medium text-slate-800 mb-1">
                  Book Title <span className="text-rose-500" aria-hidden="true">*</span>
                </label>
                <input
                  id="title"
                  name="title"
                  type="text"
                  required
                  maxLength={200}
                  value={form.title}
                  onChange={handleChange}
                  placeholder="e.g. Introduction to Algorithms (CLRS)"
                  aria-invalid={errors.title ? 'true' : 'false'}
                  className={`w-full min-h-[48px] rounded-xl border bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400 transition-colors ${
                    errors.title
                      ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 focus:outline-none'
                      : 'border-slate-300 hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none'
                  }`}
                />
                <FieldError id="title-error" message={errors.title} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="genre" className="block text-sm font-medium text-slate-800 mb-1">
                    Genre <span className="text-rose-500" aria-hidden="true">*</span>
                  </label>
                  <select
                    id="genre"
                    name="genre"
                    required
                    value={form.genre}
                    onChange={handleChange}
                    aria-invalid={errors.genre ? 'true' : 'false'}
                    className={`w-full min-h-[48px] rounded-xl border bg-white px-3.5 py-2.5 text-slate-900 transition-colors ${
                      errors.genre
                        ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 focus:outline-none'
                        : 'border-slate-300 hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none'
                    }`}
                  >
                    <option value="">Select a genre</option>
                    {GENRES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                  <FieldError id="genre-error" message={errors.genre} />
                </div>

                <div>
                  <label htmlFor="condition" className="block text-sm font-medium text-slate-800 mb-1">
                    Book Condition <span className="text-rose-500" aria-hidden="true">*</span>
                  </label>
                  <select
                    id="condition"
                    name="condition"
                    required
                    value={form.condition}
                    onChange={handleChange}
                    aria-invalid={errors.condition ? 'true' : 'false'}
                    className={`w-full min-h-[48px] rounded-xl border bg-white px-3.5 py-2.5 text-slate-900 transition-colors ${
                      errors.condition
                        ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 focus:outline-none'
                        : 'border-slate-300 hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none'
                    }`}
                  >
                    <option value="">Select condition</option>
                    {CONDITIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <FieldError id="condition-error" message={errors.condition} />
                </div>
              </div>
            </section>

            {/* Section 2: Sharing Type Cards + Conditional Rental Details */}
            <section className="pt-5 border-t border-slate-100 space-y-4">
              <fieldset>
                <legend className="text-sm font-medium text-slate-800 mb-3">
                  Sharing Type <span className="text-rose-500" aria-hidden="true">*</span>
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <button
                    type="button"
                    onClick={() => handleSharingTypeSelect('FREE')}
                    aria-pressed={form.sharingType === 'FREE'}
                    className={`text-left rounded-2xl border-2 p-4 transition-all cursor-pointer flex items-start gap-3.5 ${
                      form.sharingType === 'FREE'
                        ? 'border-emerald-600 bg-emerald-50/70 ring-4 ring-emerald-600/10'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div
                      className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                        form.sharingType === 'FREE'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <Gift className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="font-display text-base font-bold text-slate-900">Free</p>
                      <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                        Share for free borrowing at ₹0 with fellow ANITS students.
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSharingTypeSelect('RENT')}
                    aria-pressed={form.sharingType === 'RENT'}
                    className={`text-left rounded-2xl border-2 p-4 transition-all cursor-pointer flex items-start gap-3.5 ${
                      form.sharingType === 'RENT'
                        ? 'border-indigo-600 bg-indigo-50/70 ring-4 ring-indigo-600/10'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div
                      className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                        form.sharingType === 'RENT'
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <IndianRupee className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="font-display text-base font-bold text-slate-900">Rent</p>
                      <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                        Set a rental fee in ₹ and the number of borrowing days.
                      </p>
                    </div>
                  </button>
                </div>
              </fieldset>

              {form.sharingType === 'FREE' ? (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex items-center gap-2.5 text-sm font-medium text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                  <span>Available for free borrowing.</span>
                  <span className="ml-auto font-mono font-bold text-emerald-700">₹0</span>
                </div>
              ) : (
                <div className="rounded-2xl bg-indigo-50/50 border border-indigo-100 p-4 sm:p-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="rentalPrice" className="block text-sm font-medium text-slate-800 mb-1">
                        Rental Price (₹) <span className="text-rose-500" aria-hidden="true">*</span>
                      </label>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 font-semibold">
                          ₹
                        </span>
                        <input
                          id="rentalPrice"
                          name="rentalPrice"
                          type="number"
                          inputMode="decimal"
                          min="0.01"
                          step="0.01"
                          required
                          placeholder="e.g. 50"
                          value={form.rentalPrice}
                          onChange={handleChange}
                          aria-invalid={errors.rentalPrice ? 'true' : 'false'}
                          className={`w-full min-h-[48px] rounded-xl border bg-white pl-8 pr-3.5 py-2.5 text-slate-900 placeholder:text-slate-400 ${
                            errors.rentalPrice
                              ? 'border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 focus:outline-none'
                              : 'border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none'
                          }`}
                        />
                      </div>
                      <FieldError id="rentalPrice-error" message={errors.rentalPrice} />
                    </div>

                    <div>
                      <label htmlFor="rentalDurationDays" className="block text-sm font-medium text-slate-800 mb-1">
                        Rental Duration (Days) <span className="text-rose-500" aria-hidden="true">*</span>
                      </label>
                      <div className="relative">
                        <CalendarClock className="pointer-events-none h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                        <input
                          id="rentalDurationDays"
                          name="rentalDurationDays"
                          type="number"
                          inputMode="numeric"
                          min="1"
                          max="365"
                          step="1"
                          required
                          placeholder="e.g. 7"
                          value={form.rentalDurationDays}
                          onChange={handleChange}
                          aria-invalid={errors.rentalDurationDays ? 'true' : 'false'}
                          className={`w-full min-h-[48px] rounded-xl border bg-white pl-10 pr-3.5 py-2.5 text-slate-900 placeholder:text-slate-400 ${
                            errors.rentalDurationDays
                              ? 'border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 focus:outline-none'
                              : 'border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none'
                          }`}
                        />
                      </div>
                      <FieldError id="rentalDurationDays-error" message={errors.rentalDurationDays} />
                    </div>
                  </div>

                  <div className="rounded-xl bg-white border border-indigo-200 px-4 py-2.5 text-sm text-indigo-900 flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-600">Rental Summary</span>
                    <span className="font-bold text-indigo-700">{rentalSummary}</span>
                  </div>
                </div>
              )}
            </section>

            {/* Section 3: Additional Details & Cover Upload */}
            <section className="pt-5 border-t border-slate-100 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="availableQuantity" className="block text-sm font-medium text-slate-800 mb-1">
                    Available Quantity <span className="text-rose-500" aria-hidden="true">*</span>
                  </label>
                  <input
                    id="availableQuantity"
                    name="availableQuantity"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="1000"
                    step="1"
                    required
                    value={form.availableQuantity}
                    onChange={handleChange}
                    aria-invalid={errors.availableQuantity ? 'true' : 'false'}
                    className={`w-full min-h-[48px] rounded-xl border bg-white px-3.5 py-2.5 text-slate-900 ${
                      errors.availableQuantity
                        ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 focus:outline-none'
                        : 'border-slate-300 hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none'
                    }`}
                  />
                  <FieldError id="availableQuantity-error" message={errors.availableQuantity} />
                </div>

                <div>
                  <label htmlFor="pickupLocation" className="block text-sm font-medium text-slate-800 mb-1">
                    Campus Pickup Location <span className="text-rose-500" aria-hidden="true">*</span>
                  </label>
                  <div className="relative">
                    <MapPin className="pointer-events-none h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      id="pickupLocation"
                      name="pickupLocation"
                      type="text"
                      required
                      maxLength={200}
                      placeholder="e.g. Central Library Entrance"
                      value={form.pickupLocation}
                      onChange={handleChange}
                      aria-invalid={errors.pickupLocation ? 'true' : 'false'}
                      className={`w-full min-h-[48px] rounded-xl border bg-white pl-10 pr-3.5 py-2.5 text-slate-900 placeholder:text-slate-400 ${
                        errors.pickupLocation
                          ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 focus:outline-none'
                          : 'border-slate-300 hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none'
                      }`}
                    />
                  </div>
                  <FieldError id="pickupLocation-error" message={errors.pickupLocation} />
                </div>
              </div>

              <div>
                <label htmlFor="description" className="block text-sm font-medium text-slate-800 mb-1">
                  Book Description <span className="text-xs font-normal text-slate-400">(Optional)</span>
                </label>
                <textarea
                  id="description"
                  name="description"
                  rows={3}
                  maxLength={2000}
                  value={form.description}
                  onChange={handleChange}
                  placeholder="Edition, author, highlights/notes inside, preferred pickup timings…"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none"
                />
                <FieldError id="description-error" message={errors.description} />
              </div>

              {/* Cover Upload */}
              <div>
                <label htmlFor="coverImage" className="block text-sm font-medium text-slate-800 mb-1">
                  Book Cover / Image <span className="text-xs font-normal text-slate-400">(Optional &middot; JPG, JPEG, PNG &middot; Max 5 MB)</span>
                </label>

                {shownPreview ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row items-center gap-4">
                    <img
                      src={shownPreview}
                      alt="Book cover preview"
                      className="h-36 w-28 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
                    />
                    <div className="flex-1 text-center sm:text-left min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {coverFile ? coverFile.name : 'Current cover image'}
                      </p>
                      {coverFile && (
                        <p className="text-xs text-slate-500 mt-0.5">{formatBytes(coverFile.size)}</p>
                      )}
                      <div className="mt-3 flex flex-wrap justify-center sm:justify-start gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          Replace image
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCoverFile(null);
                            setRemoveCover(true);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleCoverPick(e.dataTransfer.files?.[0]);
                    }}
                    className={`rounded-xl border-2 border-dashed px-5 py-7 text-center cursor-pointer transition-colors ${
                      errors.coverImage
                        ? 'border-rose-400 bg-rose-50/40'
                        : 'border-slate-300 bg-slate-50/60 hover:border-indigo-400 hover:bg-indigo-50/30'
                    }`}
                  >
                    <div className="mx-auto h-11 w-11 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-indigo-600 mb-2.5">
                      <ImagePlus className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <p className="text-sm font-medium text-slate-800">Click to upload or drag a cover photo</p>
                    <p className="text-xs text-slate-500 mt-1">JPG, JPEG, or PNG &middot; Max 5 MB</p>
                  </div>
                )}

                <input
                  ref={fileInputRef}
                  id="coverImage"
                  name="coverImage"
                  type="file"
                  accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                  className="sr-only"
                  onChange={(e) => {
                    handleCoverPick(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <FieldError id="coverImage-error" message={errors.coverImage} />
              </div>
            </section>

            {/* Actions */}
            <div className="pt-4 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
              <Link
                to="/books/my-listings"
                className="min-h-[48px] inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                Cancel
              </Link>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-70 transition-all cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>{isEditing ? 'Saving changes…' : 'Uploading book…'}</span>
                  </>
                ) : (
                  <span>{isEditing ? 'Save Changes' : 'Publish Book Listing'}</span>
                )}
              </button>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}

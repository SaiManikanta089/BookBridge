import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen,
  CalendarClock,
  Loader2,
  MapPin,
  MessageSquarePlus,
  Search,
  User,
} from 'lucide-react';
import StudentHeader from '../components/StudentHeader.jsx';
import Alert from '../components/Alert.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api, getPrivateDocumentUrl } from '../lib/api.js';

const GENRES = [
  '',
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

export default function BrowseBooksPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [books, setBooks] = useState([]);
  const [search, setSearch] = useState('');
  const [genre, setGenre] = useState('');
  const [sharingType, setSharingType] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [requestingId, setRequestingId] = useState('');

  const loadBooks = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getBooks({
        search: search.trim(),
        genre,
        sharingType,
      });
      setBooks(data.books || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, genre, sharingType]);

  useEffect(() => {
    const timer = setTimeout(loadBooks, 200);
    return () => clearTimeout(timer);
  }, [loadBooks]);

  async function handleRequestBook(book) {
    setRequestingId(book.id);
    setError('');
    try {
      const res = await api.createBorrowingRequest({
        bookId: book.id,
        pickupLocation: book.pickupLocation,
      });
      if (res.conversationId) {
        navigate(`/messages/${res.conversationId}`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setRequestingId('');
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <StudentHeader />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 animate-fade-up">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Browse ANITS Books
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Send a borrowing or rental request to open a private chat with the verified book owner.
          </p>
        </div>

        {error && <Alert variant="error">{error}</Alert>}

        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by title or description…"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-4 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none"
            />
          </div>

          <select
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
            aria-label="Filter by genre"
            className="min-h-[44px] sm:w-44 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-600 focus:outline-none"
          >
            <option value="">All genres</option>
            {GENRES.filter(Boolean).map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>

          <select
            value={sharingType}
            onChange={(e) => setSharingType(e.target.value)}
            aria-label="Filter by sharing type"
            className="min-h-[44px] sm:w-36 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-600 focus:outline-none"
          >
            <option value="">Free &amp; Rent</option>
            <option value="FREE">Free only</option>
            <option value="RENT">Rent only</option>
          </select>
        </div>

        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200 py-20 flex items-center justify-center gap-2 text-sm text-slate-600">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-600" aria-hidden="true" />
            Loading books…
          </div>
        ) : books.length === 0 ? (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 py-16 text-center px-6">
            <p className="font-semibold text-slate-900">No books match your filters</p>
            <p className="text-sm text-slate-500 mt-1">
              Try another keyword or clear your filters to browse all campus listings.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {books.map((book) => {
              const isFree = book.sharingType === 'FREE';
              const isMine = book.ownerId === user?.id;
              const priceNum = Number(book.rentalPrice);
              const priceDisplay = Number.isInteger(priceNum) ? priceNum : priceNum.toFixed(2);

              return (
                <article
                  key={book.id}
                  className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden shadow-2xs flex flex-col"
                >
                  <div className="h-44 bg-gradient-to-br from-navy-900 to-indigo-950 relative overflow-hidden flex items-center justify-center">
                    {book.coverUrl ? (
                      <img
                        src={getPrivateDocumentUrl(book.coverUrl)}
                        alt={book.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <BookOpen className="h-12 w-12 text-indigo-300/60" aria-hidden="true" />
                    )}
                    <span
                      className={`absolute top-3 right-3 rounded-full px-3 py-1 text-xs font-bold shadow-xs ${
                        isFree ? 'bg-emerald-600 text-white' : 'bg-orange-500 text-white'
                      }`}
                    >
                      {isFree ? 'FREE' : `₹${priceDisplay}`}
                    </span>
                  </div>

                  <div className="p-5 flex-1 flex flex-col gap-3">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-600">
                        {book.genre} &middot; <span className="text-slate-500">{book.condition}</span>
                      </p>
                      <h2 className="font-display text-lg font-bold text-slate-900 mt-1 line-clamp-2">
                        {book.title}
                      </h2>
                    </div>

                    {book.description && (
                      <p className="text-xs text-slate-600 line-clamp-2">{book.description}</p>
                    )}

                    <div className="space-y-1.5 text-xs text-slate-600 pt-2 border-t border-slate-100 mt-auto">
                      <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                        <CalendarClock className="h-3.5 w-3.5 text-indigo-500 shrink-0" aria-hidden="true" />
                        {isFree
                          ? 'Available for free borrowing.'
                          : `₹${priceDisplay} for ${book.rentalDurationDays} days.`}
                      </p>
                      <p className="flex items-center gap-1.5 truncate">
                        <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span className="truncate">{book.pickupLocation}</span>
                      </p>
                      <p className="flex items-center gap-1.5 text-slate-500">
                        <User className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span>
                          {book.ownerName} ({book.ownerDepartment})
                        </span>
                      </p>
                    </div>

                    {isMine ? (
                      <button
                        type="button"
                        onClick={() => navigate(`/books/${book.id}/edit`)}
                        className="mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        Manage your listing
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={requestingId === book.id}
                        onClick={() => handleRequestBook(book)}
                        className="mt-2 w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        {requestingId === book.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {isFree ? 'Request to Borrow & Chat' : 'Request to Rent & Chat'}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BookOpen,
  CalendarClock,
  Loader2,
  MapPin,
  Package,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import StudentHeader from '../components/StudentHeader.jsx';
import Alert from '../components/Alert.jsx';
import { api, getPrivateDocumentUrl } from '../lib/api.js';

export default function MyBooksPage() {
  const location = useLocation();
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flashSuccess, setFlashSuccess] = useState(location.state?.flashSuccess || '');
  const [deletingId, setDeletingId] = useState('');

  const loadBooks = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getMyBooks();
      setBooks(data.books || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBooks();
  }, [loadBooks]);

  async function handleDelete(book) {
    const confirmed = window.confirm(
      `Delete "${book.title}" from your BookBridge listings? This action cannot be undone.`
    );
    if (!confirmed) return;

    setDeletingId(book.id);
    setError('');
    setFlashSuccess('');
    try {
      await api.deleteBook(book.id);
      setBooks((prev) => prev.filter((item) => item.id !== book.id));
      setFlashSuccess(`"${book.title}" was deleted.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setDeletingId('');
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <StudentHeader />

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 animate-fade-up">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              My Book Listings
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Manage the textbooks you&rsquo;ve shared for free or listed for rental inside ANITS.
            </p>
          </div>

          <Link
            to="/books/add"
            className="inline-flex self-start sm:self-auto items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 hover:bg-indigo-700 transition-colors"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Book
          </Link>
        </div>

        {flashSuccess && <Alert variant="success">{flashSuccess}</Alert>}
        {error && <Alert variant="error">{error}</Alert>}

        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200 py-20 flex items-center justify-center gap-2 text-sm text-slate-600">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-600" aria-hidden="true" />
            Loading your book listings…
          </div>
        ) : books.length === 0 ? (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 py-16 px-6 text-center">
            <div className="mx-auto h-12 w-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-4">
              <BookOpen className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              You haven&rsquo;t listed any books yet
            </h2>
            <p className="text-sm text-slate-600 mt-1 max-w-md mx-auto">
              Upload a textbook for free borrowing or paid rental to help fellow verified ANITS students.
            </p>
            <Link
              to="/books/add"
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add your first book
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {books.map((book) => {
              const isFree = book.sharingType === 'FREE';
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
                        isFree
                          ? 'bg-emerald-600 text-white'
                          : 'bg-orange-500 text-white'
                      }`}
                    >
                      {isFree ? 'FREE' : `₹${priceDisplay}`}
                    </span>
                  </div>

                  <div className="p-5 flex-1 flex flex-col gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-indigo-600">
                        <span>{book.genre}</span>
                        <span className="text-slate-300">&bull;</span>
                        <span className="text-slate-500">{book.condition}</span>
                      </div>
                      <h2 className="font-display text-lg font-bold text-slate-900 mt-1 line-clamp-2">
                        {book.title}
                      </h2>
                    </div>

                    {book.description && (
                      <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                        {book.description}
                      </p>
                    )}

                    <div className="space-y-1.5 text-xs text-slate-600 pt-2 border-t border-slate-100 mt-auto">
                      <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                        <CalendarClock className="h-3.5 w-3.5 text-indigo-500 shrink-0" aria-hidden="true" />
                        {isFree
                          ? 'Available for free borrowing.'
                          : `₹${priceDisplay} for ${book.rentalDurationDays} ${book.rentalDurationDays === 1 ? 'day' : 'days'}.`}
                      </p>
                      <p className="flex items-center gap-1.5">
                        <Package className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span>Qty: {book.availableQuantity}</span>
                      </p>
                      <p className="flex items-center gap-1.5 truncate">
                        <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span className="truncate">{book.pickupLocation}</span>
                      </p>
                    </div>

                    <div className="pt-3 flex items-center gap-2">
                      <Link
                        to={`/books/${book.id}/edit`}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit
                      </Link>
                      <button
                        type="button"
                        disabled={deletingId === book.id}
                        onClick={() => handleDelete(book)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        {deletingId === book.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Delete
                      </button>
                    </div>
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

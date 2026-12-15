import { createBrowserRouter, Link, RouterProvider } from 'react-router';
import { Home } from './pages/Home';
import { Room } from './pages/Room';
import { SwRegistration } from './pwa/SwRegistration';

function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 p-safe-6">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <Link to="/" className="inline-flex min-h-12 items-center px-4 underline">
        Back to home
      </Link>
    </main>
  );
}

const router = createBrowserRouter([
  { path: '/', element: <Home /> },
  { path: '/r/:roomId', element: <Room /> },
  { path: '*', element: <NotFound /> },
]);

export function App() {
  return (
    <>
      <SwRegistration />
      <RouterProvider router={router} />
    </>
  );
}

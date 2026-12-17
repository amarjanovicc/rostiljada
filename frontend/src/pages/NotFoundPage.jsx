import { SearchX } from 'lucide-react';
import { MessageScreen } from '../components/ui';

export default function NotFoundPage() {
  return (
    <MessageScreen icon={SearchX} title="Stranica nije pronađena">
      <p>Adresa koju si otvorio ne postoji. Provjeri link ili se vrati na prijave.</p>
      <a href="/" className="t-btn">
        Na prijave
      </a>
    </MessageScreen>
  );
}

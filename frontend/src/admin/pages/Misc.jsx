import { Link } from 'react-router-dom';
import { Compass, Lock } from 'lucide-react';
import { EmptyState } from '../ui';

const linkClass = 'font-medium text-indigo-700 underline rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600';

export function Forbidden() {
  return (
    <EmptyState icon={Lock} title="Nemate pristup ovoj stranici" action={<Link to="/admin/eventi" className={linkClass}>Natrag na evente</Link>}>
      Vaša uloga ne dopušta ovu radnju. Ako vam je pristup potreban, javite se administratoru organizacije.
    </EmptyState>
  );
}

export function NotFound() {
  return (
    <EmptyState icon={Compass} title="Stranica ne postoji" action={<Link to="/admin/eventi" className={linkClass}>Natrag na evente</Link>}>
      Adresa je možda pogrešno upisana ili je zapis u međuvremenu obrisan.
    </EmptyState>
  );
}

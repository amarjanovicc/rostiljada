import Dropdown from './Dropdown';
import { dayLabel } from '../lib/format';

export default function DaySelect({ days, dayId, onChange }) {
  const options = days.map((day) => ({ value: day.id, label: dayLabel(day) }));
  return <Dropdown label="Odaberi dan:" placeholder="Odaberi dan" options={options} value={dayId} onChange={onChange} />;
}

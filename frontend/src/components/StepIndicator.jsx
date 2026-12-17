const STEPS = ['Dan', 'Sport', 'Tim'];

/** Koraci prijave. Na već dostupne korake se može vratiti klikom ili tipkovnicom. */
export default function StepIndicator({ step, maxStep, onStepClick }) {
  return (
    <ol className="mb-8 flex list-none items-start justify-between p-0 sm:mb-10 sm:px-2" aria-label="Koraci prijave">
      {STEPS.map((label, i) => {
        const number = i + 1;
        const isCurrent = number === step;
        const isCompleted = number < step;
        const reachable = number <= maxStep && !isCurrent;

        const circle = isCompleted
          ? 'bg-t-step-done text-t-step-text'
          : isCurrent
            ? 'bg-t-step-now text-t-step-text'
            : 'bg-t-step-next text-t-label';

        return (
          <li key={label} className="flex-1 text-center">
            <button
              type="button"
              disabled={!reachable}
              aria-current={isCurrent ? 'step' : undefined}
              aria-label={`Korak ${number}: ${label}${isCompleted ? ' (dovršen)' : ''}`}
              onClick={() => onStepClick(number)}
              className={`mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full text-base font-bold transition-colors duration-300 ${circle} ${
                reachable ? 'cursor-pointer' : 'cursor-default'
              }`}
            >
              {number}
            </button>
            <div
              aria-hidden="true"
              className={`text-sm tracking-wide transition-opacity duration-300 ${isCurrent ? 'font-bold' : 'opacity-60'}`}
            >
              {label}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

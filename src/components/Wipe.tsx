/** The amber-then-black shard that wipes across between Home and Settings (decoration only). */
export function Wipe() {
  return (
    <div className="wipe go" aria-hidden="true" data-testid="wipe">
      <i className="w1" />
      <i className="w2" />
    </div>
  );
}

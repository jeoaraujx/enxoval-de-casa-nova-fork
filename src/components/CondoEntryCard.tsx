// Entrada para "Meu condomínio" na visão geral (Meu Lar). Cartão leve, sem buscar nada no servidor: a tela do
// condomínio só carrega quando a pessoa abre.
import { Button } from './ui/button';
import { Building2 } from './icons';
import { capture } from '../analytics';
import '../condo.css';

export function CondoEntryCard({ onOpen }: { onOpen: () => void }) {
  return (
    <section className="condo-entry" aria-labelledby="condo-entry-title">
      <span className="condo-hero-icon" aria-hidden="true"><Building2 size={22} /></span>
      <div className="condo-entry-copy">
        <h2 id="condo-entry-title">Meu condomínio</h2>
        <p>Indicações de box, armário, tela e instaladores de quem mora no seu prédio, e compras em grupo com desconto.</p>
      </div>
      <Button variant="brand" size="brand" className="button button-outline" onClick={() => { capture('condo_entry_opened', { source: 'overview' }); onOpen(); }}>
        Ver meu condomínio
      </Button>
    </section>
  );
}

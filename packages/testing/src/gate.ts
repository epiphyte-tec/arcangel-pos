export interface Gate {
  /** Abre la compuerta: resuelve `opened`. Llamarla más de una vez no hace nada. */
  open: () => void;
  /** Se resuelve cuando alguien llama a `open()`. */
  opened: Promise<void>;
}

/**
 * Compuerta para detener una transacción a la mitad: el código bajo prueba
 * hace `await gate.opened` (dentro de un repository reemplazado, por ejemplo)
 * y la prueba decide cuándo continúa con `gate.open()`. Así se reproduce un
 * intercalado exacto entre dos transacciones, sin depender del azar.
 */
export function createGate(): Gate {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

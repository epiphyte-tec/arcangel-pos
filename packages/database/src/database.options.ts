export interface DatabaseModuleOptions {
  /** URL de PostgreSQL, p. ej. la variable DATABASE_URL del servicio. */
  connectionString: string;
  /** Máximo de conexiones del pool. Por defecto, 10. */
  poolMax?: number;
}

export const LOCAL_DATABASE = {
  container: "delfos-postgres",
  volume: "delfos-postgres-data",
  host: "127.0.0.1",
  port: 55434,
  user: "delfos",
  password: "delfos-local",
  database: "delfos",
};

const { user, password, host, port, database } = LOCAL_DATABASE;

export const LOCAL_DATABASE_URL = `postgres://${user}:${password}@${host}:${port}/${database}`;

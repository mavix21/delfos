FROM --platform=linux/amd64 oven/bun:1.4.5-debian AS stellar
RUN apt-get update && apt-get install --yes --no-install-recommends ca-certificates curl
RUN curl --fail --silent --show-error --location --output /tmp/stellar.tar.gz \
    https://github.com/stellar/stellar-cli/releases/download/v30.0.1/stellar-cli-30.0.1-x86_64-unknown-linux-gnu.tar.gz \
  && echo "48c70074020e09af0a3ebbd2bf62d53c9aec47935e49a112d3cd90fb4e37658f  /tmp/stellar.tar.gz" | sha256sum --check \
  && tar -xzf /tmp/stellar.tar.gz -C /usr/local/bin stellar

FROM --platform=linux/amd64 oven/bun:1.4.5-debian
RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates libdbus-1-3 libudev1 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=stellar /usr/local/bin/stellar /usr/local/bin/stellar
WORKDIR /delfos
COPY . .
RUN bun install --frozen-lockfile --production --ignore-scripts \
  --filter @delfos/contracts --filter @delfos/indexer
CMD ["bash", "apps/keeper/container/start.sh"]

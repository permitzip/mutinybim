# Stateless simulation worker for "EnergyPlus version 26.1.0" software.
#
# Build from the repository root:
#   docker build -f services/thermal-worker/Dockerfile -t mutinybim-thermal-worker .
#
# Multi-architecture builds (linux/amd64 and linux/arm64):
#   docker buildx build --platform linux/amd64,linux/arm64 \
#     -f services/thermal-worker/Dockerfile -t mutinybim-thermal-worker .

ARG BASE_IMAGE=ubuntu:24.04
FROM ${BASE_IMAGE}

ARG TARGETARCH
ARG ENERGYPLUS_VERSION=26.1.0
ARG ENERGYPLUS_SHA=6f2e40d102
# Leave empty to auto-select from container architecture (Linux-Ubuntu24.04-x86_64 or Linux-Ubuntu24.04-arm64).
ARG ENERGYPLUS_OS=
# Optional full tarball URL override for air-gapped mirrors or alternate builds.
ARG ENERGYPLUS_URL=

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    gnupg \
    libgfortran5 \
    libgomp1 \
    libsqlite3-0 \
    libx11-6 \
    libexpat1 \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

# Install official "EnergyPlus version 26.1.0" software Linux distribution matching the
# container's actual architecture (`uname -m`) and strip non-runtime example/weather/doc trees.
RUN set -eux; \
    OS="${ENERGYPLUS_OS}"; \
    if [ -z "${OS}" ]; then \
      ARCH="${TARGETARCH:-$(uname -m)}"; \
      case "${ARCH}" in \
        arm64|aarch64) OS="Linux-Ubuntu24.04-arm64" ;; \
        amd64|x86_64)  OS="Linux-Ubuntu24.04-x86_64" ;; \
        *) echo "Unsupported architecture: ${ARCH}" >&2; exit 1 ;; \
      esac; \
    fi; \
    URL="${ENERGYPLUS_URL:-https://github.com/NatLabRockies/EnergyPlus/releases/download/v${ENERGYPLUS_VERSION}/EnergyPlus-${ENERGYPLUS_VERSION}-${ENERGYPLUS_SHA}-${OS}.tar.gz}"; \
    echo "Installing EnergyPlus version ${ENERGYPLUS_VERSION} (${OS}) from ${URL}"; \
    curl -fsSL -o /tmp/energyplus.tar.gz "${URL}"; \
    mkdir -p /usr/local/EnergyPlus; \
    tar -xzf /tmp/energyplus.tar.gz -C /usr/local/EnergyPlus --strip-components=1; \
    rm -f /tmp/energyplus.tar.gz; \
    rm -rf /usr/local/EnergyPlus/ExampleFiles \
           /usr/local/EnergyPlus/WeatherData \
           /usr/local/EnergyPlus/Documentation \
           /usr/local/EnergyPlus/DataSets \
           /usr/local/EnergyPlus/MacroDataSets; \
    ln -sf /usr/local/EnergyPlus/energyplus /usr/local/bin/energyplus; \
    if [ -x /usr/local/EnergyPlus/ExpandObjects ]; then ln -sf /usr/local/EnergyPlus/ExpandObjects /usr/local/bin/ExpandObjects; fi; \
    if [ -x /usr/local/EnergyPlus/ReadVarsESO ]; then ln -sf /usr/local/EnergyPlus/ReadVarsESO /usr/local/bin/ReadVarsESO; fi; \
    /usr/local/bin/energyplus --version

WORKDIR /app/services/thermal-worker
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8090 \
    ENERGYPLUS_BIN=/usr/local/bin/energyplus

COPY services/thermal-worker/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

COPY services/thermal-worker/LICENSE ./LICENSE
COPY services/thermal-worker/README.md ./README.md
COPY services/thermal-worker/src ./src

USER ubuntu
EXPOSE 8090

CMD ["node", "--import", "tsx", "src/server.ts"]

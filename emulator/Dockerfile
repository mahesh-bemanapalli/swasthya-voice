# Firebase Emulator Suite (Auth + Firestore) for one-command local startup.
# The emulators need Java 21+ and Node; we combine a Temurin JRE with the official Node binary.
FROM node:22-bookworm-slim AS node

FROM eclipse-temurin:21-jre-jammy
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && npm install -g firebase-tools@15.37.0 --no-audit --no-fund \
 && npm cache clean --force

WORKDIR /emulator
COPY firebase.json firestore.rules ./
# Pre-download emulator jars at build time so `docker compose up` works offline afterwards.
RUN firebase setup:emulators:firestore && firebase setup:emulators:ui || true

EXPOSE 4000 8081 9099
# "demo-" project IDs run fully offline with no real Firebase project.
CMD ["firebase", "emulators:start", "--project", "demo-swasthya", "--only", "auth,firestore"]

FROM node:22-alpine AS frontend-builder

WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM golang:1.26-alpine AS backend-builder

WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o /out/seraph .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=backend-builder /out/seraph /seraph
COPY --from=frontend-builder /src/frontend/dist /static
COPY benchmark/results.json /benchmark/results.json
COPY benchmark/agentdojo_results.json /benchmark/agentdojo_results.json
ENV SERAPH_STATIC_DIR=/static
ENV SERAPH_BENCHMARK_FILE=/benchmark/results.json
ENV SERAPH_AGENTDOJO_FILE=/benchmark/agentdojo_results.json
EXPOSE 8080
ENTRYPOINT ["/seraph"]

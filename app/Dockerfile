FROM golang:1.27.5-alpine AS build
WORKDIR /src
COPY go.mod *.go index.html logo.png ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/fund-desk . \
    && mkdir -p /out/data && touch /out/data/.keep

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /out/fund-desk /fund-desk
COPY --from=build --chown=1000:1000 /out/data/ /data/
ENV FUND_LISTEN=0.0.0.0 \
    FUND_PORT=8080 \
    FUND_DATA_DIR=/data \
    FUND_MODE=docker
USER 1000:1000
EXPOSE 8080
ENTRYPOINT ["/fund-desk"]

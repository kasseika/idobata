/**
 * テスト用の HTTP サーバーを 127.0.0.1 で起動するヘルパーのテスト（issue #279, #261）
 *
 * 目的: supertest にアプリを直接渡すと、サーバーは「::」（IPv4 と IPv6 の両方）で待ち受け、
 *       リクエストは 127.0.0.1 へ送られる。macOS では、ほかのプロセスが 127.0.0.1 だけで待ち受けている
 *       ポートを「::」のサーバーが重ねて使えるため、リクエストがそのプロセスに届き、404 等が返ることがあった。
 *       ヘルパーがサーバーを 127.0.0.1 で起動し、リクエストがテスト対象のアプリに届くことを検証する。
 * 前提: 観測するのは、サーバーの待ち受けアドレス、HTTP の応答、テストの後のサーバーの状態である。
 */
import http from "node:http";
import express from "express";
import { afterAll, describe, expect, test } from "vitest";
import { listenOnLoopback, request } from "./loopbackServer.js";

/** テーマの一覧を返すだけのアプリ */
const createApp = () => {
  const app = express();
  app.get("/api/themes", (_req, res) => {
    res.status(200).json({ message: "テスト対象のアプリのテーマ一覧です" });
  });
  return app;
};

/** 前のテストで起動したサーバー（テストの後に閉じられたかを次のテストで確かめる） */
let serverFromPreviousTest: http.Server | undefined;

describe("listenOnLoopback", () => {
  test("サーバーを 127.0.0.1 で待ち受けた状態で返すこと", async () => {
    const server = await listenOnLoopback(createApp());
    serverFromPreviousTest = server;

    expect(server.listening).toBe(true);
    expect(server.address()).toMatchObject({
      address: "127.0.0.1",
      family: "IPv4",
    });
  });

  test("前のテストで起動したサーバーは、テストの後に閉じられていること", () => {
    expect(serverFromPreviousTest?.listening).toBe(false);
  });

  test("返したサーバーへのリクエストは、テスト対象のアプリに届くこと", async () => {
    const res = await request(await listenOnLoopback(createApp())).get(
      "/api/themes"
    );

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("テスト対象のアプリのテーマ一覧です");
  });
});

describe("同じポートを 127.0.0.1 だけで待ち受ける別のサーバーがある場合", () => {
  /** テスト対象とは別のプロセスの代わりに、127.0.0.1 だけで待ち受けるサーバー */
  const foreignServer = http.createServer((_req, res) => {
    res.statusCode = 404;
    res.end("別のサーバーです");
  });

  afterAll(() => {
    foreignServer.close();
  });

  test("ヘルパーは、別のサーバーが 127.0.0.1 で使っているポートでは待ち受けないこと", async () => {
    await new Promise<void>((resolve) =>
      foreignServer.listen(0, "127.0.0.1", resolve)
    );
    const foreignAddress = foreignServer.address();
    if (foreignAddress === null || typeof foreignAddress === "string") {
      throw new Error("別のサーバーのポートを取得できませんでした");
    }

    // 127.0.0.1 では同じポートを重ねて使えないため、OS は別のポートを割り当てる
    const server = await listenOnLoopback(createApp());
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("ヘルパーのサーバーのポートを取得できませんでした");
    }
    expect(address.port).not.toBe(foreignAddress.port);
    const res = await request(server).get("/api/themes");
    expect(res.status).toBe(200);
  });
});

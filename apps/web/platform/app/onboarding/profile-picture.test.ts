import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearPendingProfilePicture,
  setPendingProfilePicture,
  shrinkPicture,
  takePendingProfilePicture,
} from "./profile-picture";

const KEY = "weldsuite:pending-profile-picture";

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the waiting profile picture", () => {
  it("is stored, taken once and then gone", () => {
    setPendingProfilePicture("data:image/webp;base64,AAAA");
    expect(window.sessionStorage.getItem(KEY)).toBe("data:image/webp;base64,AAAA");

    expect(takePendingProfilePicture()).toBe("data:image/webp;base64,AAAA");
    expect(takePendingProfilePicture()).toBeNull();
  });

  it("can be dropped", () => {
    setPendingProfilePicture("data:image/webp;base64,AAAA");
    clearPendingProfilePicture();
    expect(takePendingProfilePicture()).toBeNull();
  });

  it("never stops the signup when storage fails", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    expect(() => setPendingProfilePicture("data:image/webp;base64,AAAA")).not.toThrow();
    expect(() => clearPendingProfilePicture()).not.toThrow();
    expect(takePendingProfilePicture()).toBeNull();
  });
});

describe("shrinkPicture", () => {
  function stubImage(width: number, height: number) {
    const bitmap = { width, height, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
    return bitmap;
  }

  it("scales a large picture down to 512 px on its longest side, as WebP", async () => {
    const bitmap = stubImage(2048, 1024);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    const toDataURL = vi
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValue("data:image/webp;base64,SMALL");

    await expect(shrinkPicture(new File(["x"], "me.png", { type: "image/png" }))).resolves.toBe(
      "data:image/webp;base64,SMALL",
    );
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 512, 256);
    expect(toDataURL).toHaveBeenCalledWith("image/webp", 0.9);
    expect(bitmap.close).toHaveBeenCalled();
  });

  it("keeps a small picture at its own size", async () => {
    const bitmap = stubImage(200, 100);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/webp;base64,SAME");

    await shrinkPicture(new File(["x"], "me.png", { type: "image/png" }));
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 200, 100);
  });

  it("fails, and frees the image, without a 2D canvas", async () => {
    const bitmap = stubImage(800, 800);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

    await expect(shrinkPicture(new File(["x"], "me.png", { type: "image/png" }))).rejects.toThrow("No 2D canvas");
    expect(bitmap.close).toHaveBeenCalled();
  });
});

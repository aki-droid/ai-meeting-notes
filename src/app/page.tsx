"use client";

import { signOut, useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { upload } from "@vercel/blob/client";
import { splitAudio } from "@/lib/splitAudio";

export default function Home() {
  const { data: session } = useSession();
  const router = useRouter();

  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [title, setTitle] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [transcription, setTranscription] = useState("");
  const [segments, setSegments] = useState<
    { start: number; end: number; text: string }[]
  >([]);
  const [summary, setSummary] = useState("");
  const [isSummaryLoading, setIsSummaryLoading] = useState(false);
  const [todos, setTodos] = useState<
    {
      task: string;
      assignee: string | null;
      dueDate: string | null;
    }[]
  >([]);
  const [isTodoLoading, setIsTodoLoading] = useState(false);
  const [todoExtracted, setTodoExtracted] = useState(false);
  
  const handleTranscription = async () => {
    if (!file) {
      return;
    }

    setIsLoading(true);

    try {
      // ログイン済みの場合だけ音声を5分ごとに分割する
      const chunks = session?.user?.id
        ? await splitAudio(file)
        : [{ file, startTime: 0 }];

      const allTexts: string[] = [];
      const allSegments: typeof segments = [];

      for (const chunk of chunks) {
        let response: Response;

        if (session?.user?.id) {
          // ログイン済み：Vercel Blobにアップロード
          const blob = await upload(
            `users/${session.user.id}/${Date.now()}-${chunk.file.name}`,
            chunk.file,
            {
              access: "private",
              handleUploadUrl: "/api/uploads",
              contentType: chunk.file.type,
              multipart: chunk.file.size > 5 * 1024 * 1024,
            },
          );

          response = await fetch("/api/transcriptions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ pathname: blob.pathname }),
          });
        } else {
          // 未ログイン：音声ファイルを直接送信
          const formData = new FormData();
          formData.append("file", chunk.file);

          response = await fetch("/api/transcriptions", {
            method: "POST",
            body: formData,
          });
        }

        const responseText = await response.text();

        let data: {
          text?: string;
          segments?: typeof segments;
          error?: string;
        };

        try {
          data = JSON.parse(responseText);
        } catch {
          if (response.status === 413) {
            throw new Error(
               "音声ファイルのサイズが大きすぎるため、文字起こしできませんでした。ログインして再度お試しください。",
            );
          }
          throw new Error(
            `文字起こしに失敗しました（HTTP ${response.status}）。時間をおいて再度お試しください。`,
          );
        }

        if (!response.ok) {
          throw new Error(data.error || "文字起こしに失敗しました");
        }

        if (
          typeof data.text !== "string" ||
          !Array.isArray(data.segments)
        ) {
          throw new Error("文字起こし結果の形式が正しくありません");
        }

        allTexts.push(data.text);

        // 分割した音声のタイムスタンプを元の音声に合わせる
        allSegments.push(
          ...data.segments.map((segment) => ({
            ...segment,
            start: segment.start + chunk.startTime,
            end: segment.end + chunk.startTime,
          })),
        );
      }

      setTranscription(allTexts.join("\n"));
      setSegments(allSegments);
      setSummary("");
      setTodos([]);
      setTodoExtracted(false);
    } catch (error) {
      console.error(error);

      if (error instanceof TypeError) {
        alert(
          "通信に失敗しました。ネットワークを確認して、もう一度お試しください。",
        );
      } else {
        alert(
          error instanceof Error
            ? error.message
            : "文字起こしに失敗しました",
        );
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleSummary = async () => {
    if (!transcription) {
      return;
    }

    setIsSummaryLoading(true);

    try {
      const response = await fetch("/api/summaries", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: transcription,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "AI要約に失敗しました");
      }

      setSummary(data.summary);
     } catch (error) {
      console.error(error);

      if (error instanceof TypeError) {
        alert(
          "通信に失敗しました。ネットワークを確認して、もう一度お試しください。"
        );
      } else {
        alert(
          error instanceof Error
            ? error.message
            : "AI要約に失敗しました"
        );
      }
    } finally {
      setIsSummaryLoading(false);
    }
  };

  const handleTodos = async () => {
    if (!transcription) {
      return;
    }

    setIsTodoLoading(true);

    try {
      const response = await fetch("/api/todos", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: transcription,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "TODOの抽出に失敗しました");
      }

      setTodos(data.todos);
      setTodoExtracted(true);
    } catch (error) {
      console.error(error);

      if (error instanceof TypeError) {
        alert(
          "通信に失敗しました。ネットワークを確認して、もう一度お試しください。"
        );
      } else {
        alert(
          error instanceof Error
            ? error.message
            : "TODOの抽出に失敗しました"
        );
      }
    } finally {
      setIsTodoLoading(false);
    }
  };

      const handleSaveMeeting = async () => {
        if (!session?.user.id) {
          return;
        }

        if (!title.trim() || !transcription) {
          alert("会議タイトルを入力してください");
          return;
        }

        try {
          const response = await fetch("/api/meetings", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              title: title.trim(),
              summary,
              status: "completed",
              transcription,
              segments,
              todos,
            }),
          });

          const data = await response.json();

          if (!response.ok) {
            throw new Error(data.error || "議事録の保存に失敗しました");
          }

          alert("議事録を保存しました");
        } catch (error) {
          console.error(error);

          if (error instanceof TypeError) {
            alert(
              "通信に失敗しました。ネットワークを確認して、もう一度お試しください。"
            );
          } else {
            alert(
              error instanceof Error
                ? error.message
                : "議事録の保存に失敗しました"
            );
          }
        }
      };

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 px-6 py-4 md:flex-row md:items-center md:justify-between">
          <h1 className="text-xl font-bold text-gray-900">
            AI Meeting Notes
          </h1>

          <nav className="flex w-full items-center justify-end gap-3 md:w-auto">
            {session?.user ? (
              <>
                <span className="text-sm text-gray-700">
                  {session.user.name} さん
                </span>
                
                <button
                  type="button"
                  onClick={() => router.push("/meetings")}
                  className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
                >
                  議事録履歴
                </button>
                
                <button
                  type="button"
                  onClick={() => signOut({ callbackUrl: "/" })}
                  className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
                >
                  ログアウト
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => router.push("/login")}
                  className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
                >
                  ログイン
                </button>

                <button
                  type="button"
                  onClick={() => router.push("/register")}
                  className="rounded-md bg-black px-4 py-2 text-sm text-white hover:bg-gray-800"
                >
                  新規登録
                </button>
              </>
            )}
          </nav>
        </div>
      </header>

      <section className="mx-auto max-w-3xl px-6 py-20 text-center">
        <h2 className="text-4xl font-bold tracking-tight text-gray-900">
          AIで、議事録作成をもっと簡単に。
        </h2>

        <p className="mt-5 text-lg text-gray-600">
          音声ファイルをアップロードするだけで、
          <br />
          AIが会議の内容を文字起こしします。
        </p>

        <div className="mt-10 rounded-xl border border-gray-200 bg-white p-10">
        <div className="mb-6 text-left">
          <label
            htmlFor="meeting-title"
            className="mb-2 block font-medium text-gray-700"
          >
            会議タイトル{" "}
            {session?.user.id && (
              <span className="text-red-500">（必須）</span>
            )}
          </label>
          <input
            id="meeting-title"
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="例：定例会議"
            className="w-full rounded-md border border-gray-300 px-4 py-2 focus:border-blue-500 focus:outline-none"
          />

          {!session?.user.id && (
            <p className="mt-2 text-sm text-gray-500">
            議事録を保存するにはログインが必要です
            <br />
            ※未ログインの場合、長時間の音声は文字起こしできません。
            <br />
            &emsp;長時間の音声を利用するにはログインしてください。
            </p>
          )}
        </div>  
          <div
            onDragEnter={(event) => {
              event.preventDefault();
              setIsDragging(true);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={(event) => {
              event.preventDefault();

              if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                setIsDragging(false);
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              setIsDragging(false);

              const droppedFile = event.dataTransfer.files[0];
              if (droppedFile) {
                setFile(droppedFile);
              }
            }}
            className={`mt-4 rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors ${
              isDragging
                ? "border-blue-500 bg-blue-50"
                : "border-gray-300 bg-gray-50"
            }`}
          >
            <p className="text-gray-700">
              音声ファイルをここにドラッグ＆ドロップ
            </p>

            <p className="my-3 text-sm text-gray-500">または</p>

            <label className="inline-block cursor-pointer rounded-md bg-blue-600 px-5 py-3 font-medium text-white hover:bg-blue-700">
              ファイルを選択
              <input
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(event) => {
                  const selectedFile = event.target.files?.[0] ?? null;
                  setFile(selectedFile);
                }}
              />
             </label>

            <p className="mt-3 text-sm text-gray-500">
              対応形式：MP3、WAV、M4Aなど
            <br />
              ファイルサイズ：長時間・大容量の音声にも対応
            </p>

              {file && (
                <p className="mt-4 text-sm text-gray-700">
                  選択したファイル：{file.name}
                </p>
              )}
            </div>

          <button
            onClick={handleTranscription}
            disabled={!file || isLoading}
            className="mt-6 rounded-md bg-black px-6 py-3 font-medium text-white disabled:opacity-50"
          >
            {isLoading && (
              <span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent align-middle" />
            )}
            {isLoading ? "文字起こし中..." : "文字起こし開始"}
          </button>

          <p className="mt-3 text-sm text-gray-500">
            ※音声ファイルの長さによっては、文字起こしに時間がかかる場合があります。
          </p>

          {segments.length > 0 && (
            <div className="mt-8 rounded-xl border bg-white p-6 text-left">
              <h3 className="text-lg font-bold text-gray-900">
                文字起こし結果
              </h3>

              <div className="mt-4 space-y-3">
                {segments.map((segment, index) => (
                  <div key={index} className="flex gap-4">
                    <span className="shrink-0 font-mono text-sm text-gray-500">
                      {Math.floor(segment.start / 60)
                        .toString()
                        .padStart(2, "0")}
                      :
                      {Math.floor(segment.start % 60)
                        .toString()
                        .padStart(2, "0")}
                    </span>

                    <p className="text-gray-700">
                      {segment.text}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {transcription && (
            <div className="mt-6 flex justify-center gap-3">
              <button
                onClick={handleSummary}
                disabled={isSummaryLoading}
                className="rounded-md bg-black px-6 py-3 font-medium text-white disabled:opacity-50"
              >
                {isSummaryLoading && (
                  <span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent align-middle" />
                )}
                {isSummaryLoading ? "要約中..." : "AI要約を生成"}
              </button>

              <button
                onClick={handleTodos}
                disabled={isTodoLoading}
                className="rounded-md bg-black px-6 py-3 font-medium text-white disabled:opacity-50"
              >
                {isTodoLoading && (
                  <span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent align-middle" />
                  )}
                  {isTodoLoading ? "TODO抽出中..." : "TODOを抽出"}
              </button>
            </div>
          )}

          {summary && (
            <div className="mt-8 rounded-xl border bg-white p-6 text-left">
              <h3 className="text-lg font-bold text-gray-900">
                AI要約
              </h3>

              <p className="mt-4 whitespace-pre-wrap text-gray-700">
                {summary}
              </p>
            </div>
          )}
  
          {todoExtracted && todos.length === 0 && (
            <div className="mt-8 rounded-xl border bg-white p-6 text-left">
              <h3 className="text-lg font-bold text-gray-900">
                TODO
              </h3>

              <p className="mt-4 text-gray-600">
                TODOはありませんでした。
              </p>
            </div>
          )}
          
          {todos.length > 0 && (
            <div className="mt-8 rounded-xl border bg-white p-6 text-left">
              <h3 className="text-lg font-bold text-gray-900">
                TODO
              </h3>

              <div className="mt-4 space-y-4">
                {todos.map((todo, index) => (
                  <div
                    key={index}
                    className="rounded-lg border p-4"
                  >
                    <p className="font-medium text-gray-900">
                      {todo.task}
                    </p>

                    <div className="mt-2 text-sm text-gray-600">
                      <p>
                        担当：{todo.assignee ?? "未指定"}
                      </p>

                      <p>
                        期限：{todo.dueDate ?? "未指定"}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {transcription && session?.user.id && (
            <div className="mt-8 text-center">
              <button
                onClick={handleSaveMeeting}
                className="rounded-md bg-green-600 px-6 py-3 font-medium text-white hover:bg-green-700"
              >
                議事録を保存
              </button>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

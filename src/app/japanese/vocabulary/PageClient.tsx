"use client";
import { useCapability } from "@/context/AccessContext";

import { vocabularyReadings } from "@/lib/japanese/readings";

import { useEffect, useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useSnackbar } from "@/context/SnackbarContext";
import { useMemory } from "@/context/MemoryContext";
import { StarIcon as SolidStarIcon } from "@heroicons/react/24/solid";
import { StarIcon as OutlineStarIcon } from "@heroicons/react/24/outline";

interface Category {
  id: number;
  name: string;
}

interface Vocabulary {
  id: number;
  english: string;
  japanese: string;
  hiragana: string;
  readings?: string[];
  worst_status: string;
  percentage: string;
  category_name: string;
  starred: boolean;
}

type VocabularySort = {
  field: "english" | "percentage";
  direction: "asc" | "desc";
};

function exportVocabulary(words: Vocabulary[]) {
  const rows = [
    ["Japanese", "Readings", "English", "Category", "Starred"],
    ...words.map((word) => [
      word.japanese, vocabularyReadings(word).join(" / "), word.english,
      word.category_name, word.starred ? "Yes" : "No",
    ]),
  ];
  function cell(value = "") {
    const text = value ?? "";
    const prefix = /^\s*[=+@-]/.test(text) ? "'" : "";
    return '"' + prefix + text.replaceAll('"', '""') + '"';
  }
  const csv = rows.map((row) => row.map(cell).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  link.download = "japanese-vocabulary.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export default function VocabularyPage() {
  const canManage = useCapability("japanese.vocabulary.manage");
  const canPractice = useCapability("japanese.practice");
  const { get, set } = useMemory();
  const { showMessage } = useSnackbar();
  const router = useRouter();
  const search = get("vocab_search", "") as string;
  const selectedCategories = get("vocab_selectedCategories", []) as number[];
  const starredSort = get("vocab_starredSort", false) as boolean;
  const sort = get("vocab_sort", { field: "english", direction: "asc" }) as VocabularySort;
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [vocabulary, setVocabulary] = useState<Vocabulary[]>([]);

  // Fetch categories and vocabulary
  useEffect(() => {
    async function fetchData() {
      const [vocabRes] = await Promise.all([fetch("/api/japanese-practice/vocabulary")]);

      const vocab: Vocabulary[] = await vocabRes.json();
      setVocabulary(vocab);
    }

    async function loadCategories() {
      try {
        const res = await fetch("/api/japanese-practice/categories");
        if (!res.ok) {
          showMessage(`Failed to fetch categories: ${res.statusText}`);
          return;
        }

        const data = await res.json();
        if (!data.success || !data.categories) {
          showMessage("Failed to load categories: Invalid response");
          return;
        }

        setCategories(data.categories);
      } catch (err: unknown) {
        showMessage(
          `Failed to load categories: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    fetchData();
    loadCategories();
  }, [showMessage]);

  const toggleStar = async (vocabId: number, currentStarred: boolean) => {
    if (!canManage) return;
    try {
      const res = await fetch(`/api/japanese-practice/vocabulary/${vocabId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ starred: !currentStarred }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        showMessage(`Failed to update starred: ${data.error || res.statusText}`);
        return;
      }

      // Update the local state so the UI updates immediately
      setVocabulary((prev) =>
        prev.map((v) => (v.id === vocabId ? { ...v, starred: !currentStarred } : v)),
      );
    } catch (err: unknown) {
      showMessage(`Failed to update starred: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCheckbox = (id: number) => {
    const updated = selectedCategories.includes(id)
      ? selectedCategories.filter((c) => c !== id)
      : [...selectedCategories, id];

    set("vocab_selectedCategories", updated);
  };

  const changeSort = (field: VocabularySort["field"]) => {
    set("vocab_sort", {
      field,
      direction: sort.field === field && sort.direction === "asc" ? "desc" : "asc",
    });
  };

  const filteredVocab = useMemo(() => {
    const lowerSearch = search.toLowerCase().trim();

    const filtered = vocabulary.filter((v) => {
      const matchesSearch =
        v.english.toLowerCase().includes(lowerSearch) ||
        v.japanese.toLowerCase().includes(lowerSearch) ||
        vocabularyReadings(v).join(" ").toLowerCase().includes(lowerSearch);

      const matchesCategory =
        selectedCategories.length === 0 ||
        selectedCategories.includes(categories.find((c) => c.name === v.category_name)?.id || -1);

      return matchesSearch && matchesCategory;
    });

    filtered.sort((a, b) => {
      if (starredSort && a.starred !== b.starred) {
        return Number(b.starred) - Number(a.starred);
      }
      const comparison =
        sort.field === "percentage"
          ? (parseFloat(a.percentage) || 0) - (parseFloat(b.percentage) || 0)
          : a.english.localeCompare(b.english);
      return comparison === 0
        ? a.english.localeCompare(b.english)
        : sort.direction === "asc"
          ? comparison
          : -comparison;
    });

    return filtered;
  }, [vocabulary, search, selectedCategories, categories, starredSort, sort.field, sort.direction]);

  const averagePercentage = useMemo(() => {
    if (!filteredVocab.length) return "0.0%";
    const total = filteredVocab.reduce((sum, v) => sum + parseFloat(v.percentage), 0);
    return (total / filteredVocab.length).toFixed(2) + "%";
  }, [filteredVocab]);

  return (
    <div
      className="vocabulary-page p-2 md:p-6"
      style={{ background: "var(--background)", color: "var(--foreground)" }}
    >
      <div className="flex flex-wrap justify-end gap-2 mb-4">
        <button
          type="button"
          className="rounded-lg border border-card-border px-4 py-2 text-sm disabled:opacity-50"
          disabled={!filteredVocab.length}
          onClick={() => exportVocabulary(filteredVocab)}
        >
          Export CSV ({filteredVocab.length})
        </button>
        {canPractice && (
          <Link
            href="/japanese/practice"
            className="px-2 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 cursor-pointer"
          >
            Start Practice
          </Link>
        )}
        {canManage && (
          <Link
            href="/japanese/categories"
            className="px-2 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 cursor-pointer"
          >
            Manage Categories
          </Link>
        )}
        {canManage && (
          <Link
            href="/japanese/add-vocabulary"
            className="px-2 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 cursor-pointer"
          >
            Add Vocabulary
          </Link>
        )}
      </div>

      <h1 className="text-3xl font-bold mb-2" style={{ color: "var(--color-foreground)" }}>
        Vocabulary List
      </h1>
      <h2 className="text-xl mb-4" style={{ color: "var(--color-foreground)" }}>
        Average: {averagePercentage}
      </h2>

      <div className="flex flex-col sm:flex-row sm:items-center sm:space-x-4 mb-4 gap-2">
        <input
          type="text"
          placeholder="Search words or readings…"
          value={search}
          onChange={(e) => set("vocab_search", e.target.value)}
          autoFocus
          className="border rounded px-3 py-2 w-full sm:w-1/3 sm:shrink-0 focus:outline-none"
          style={{
            borderColor: "var(--color-card-border)",
            backgroundColor: "var(--color-card-bg)",
            color: "var(--color-foreground)",
          }}
        />

        <button
          type="button"
          className="min-h-11 rounded-lg border border-card-border px-3 text-sm md:hidden"
          aria-expanded={mobileFiltersOpen}
          aria-controls="vocabulary-category-filters"
          onClick={() => setMobileFiltersOpen((open) => !open)}
        >
          {mobileFiltersOpen ? "Hide filters" : "Filters"}
          {(selectedCategories.length > 0 || starredSort) &&
            ` (${selectedCategories.length + Number(starredSort)})`}
        </button>
        <div
          id="vocabulary-category-filters"
          className={`${mobileFiltersOpen ? "flex" : "hidden"} flex-wrap gap-2 md:flex`}
        >
          {/* ✅ Categories checkboxes */}
          {categories.map((cat) => (
            <label
              key={cat.id}
              className="flex items-center space-x-1 px-2 py-1 border rounded cursor-pointer"
              style={{ borderColor: "var(--color-card-border)" }}
            >
              <input
                type="checkbox"
                checked={selectedCategories.includes(cat.id)}
                onChange={() => handleCheckbox(cat.id)}
                className="accent-blue-500"
              />
              <span>{cat.name}</span>
            </label>
          ))}

          {/* ✅ Starred sort checkbox */}
          <label
            className="flex items-center space-x-1 px-2 py-1 border rounded cursor-pointer"
            style={{ borderColor: "var(--color-card-border)" }}
          >
            <input
              type="checkbox"
              checked={starredSort}
              onChange={() => set("vocab_starredSort", !starredSort)}
              className="accent-yellow-500"
            />
            <span>Starred first</span>
          </label>
        </div>
      </div>

      <section aria-label="Vocabulary cards" className="space-y-3 md:hidden">
        <div className="flex flex-wrap items-center gap-2 pb-1">
          <span className="text-sm text-muted">Sort</span>
          {(["english", "percentage"] as const).map((field) => (
            <button
              key={field}
              type="button"
              aria-pressed={sort.field === field}
              aria-label={`Sort by ${field === "english" ? "English" : "Percentage"}, ${sort.field === field && sort.direction === "asc" ? "descending" : "ascending"}`}
              onClick={() => changeSort(field)}
              className={`min-h-11 rounded-lg border px-3 text-sm ${sort.field === field ? "border-blue-400/60 bg-blue-500/10 text-blue-300" : "border-card-border"}`}
            >
              {field === "english" ? "English" : "Percentage"}{" "}
              <span aria-hidden="true">
                {sort.field === field ? (sort.direction === "asc" ? "↑" : "↓") : "↕"}
              </span>
            </button>
          ))}
        </div>
        {filteredVocab.map((v) => {
          const status = v.worst_status.toLowerCase();
          const statusStyle =
            status === "perfect"
              ? "border-emerald-500/50 text-emerald-400"
              : status === "good"
                ? "border-amber-400/50 text-amber-300"
                : "border-rose-500/50 text-rose-400";
          const progress = Math.min(100, Math.max(0, parseFloat(v.percentage) || 0));
          return (
            <article
              key={v.id}
              className={`overflow-hidden rounded-xl border bg-card-bg ${statusStyle}`}
            >
              <div className="flex items-start gap-2 p-3">
                <Link
                  href={`/japanese/vocabulary/${v.id}`}
                  className="min-w-0 flex-1 space-y-1 text-foreground [overflow-wrap:anywhere]"
                >
                  <h3 className="font-semibold">{v.english}</h3>
                  <p className="text-sm text-muted">{v.category_name || "Uncategorized"}</p>
                  <p lang="ja" className="pt-1 text-xl">
                    {v.japanese}
                  </p>
                  <p lang="ja" className="text-sm text-muted">
                    {vocabularyReadings(v).join(" / ")}
                  </p>
                </Link>
                <button
                  type="button"
                  disabled={!canManage}
                  aria-label={`${v.starred ? "Unstar" : "Star"} ${v.english}`}
                  aria-pressed={v.starred}
                  onClick={() => toggleStar(v.id, v.starred)}
                  className={`flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border ${v.starred ? "border-yellow-400/40 bg-yellow-400/10 text-yellow-400" : "border-card-border text-muted"}`}
                >
                  {v.starred ? (
                    <SolidStarIcon className="h-5 w-5" />
                  ) : (
                    <OutlineStarIcon className="h-5 w-5" />
                  )}
                </button>
              </div>
              <div className="border-t border-card-border px-3 py-2">
                <div className="mb-2 flex items-center justify-between gap-2 text-xs font-medium">
                  <span>{status.charAt(0).toUpperCase() + status.slice(1)}</span>
                  <span className="text-foreground">{progress.toFixed(2)}%</span>
                </div>
                <div className="h-1 rounded-full bg-foreground/10" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-current"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            </article>
          );
        })}
      </section>

      <div
        className={`vocabulary-table hidden md:block overflow-x-auto ${filteredVocab.length > 15 ? "vocabulary-table-scroll overflow-y-auto max-h-[650px]" : ""}`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr>
              {["", "English", "Japanese", "Hiragana", "Status", "Percentage", "Category"].map(
                (head, idx) => {
                  const field =
                    head === "English" ? "english" : head === "Percentage" ? "percentage" : null;
                  const active = field === sort.field;
                  return (
                    <th
                      key={idx}
                      scope="col"
                      aria-sort={
                        field
                          ? active
                            ? sort.direction === "asc"
                              ? "ascending"
                              : "descending"
                            : "none"
                          : undefined
                      }
                      className="sticky top-0 z-10 bg-card-bg border-b px-4 py-2"
                      style={{ borderColor: "var(--color-card-border)" }}
                    >
                      {field ? (
                        <button
                          type="button"
                          onClick={() => changeSort(field)}
                          aria-label={`Sort by ${head}, ${active && sort.direction === "asc" ? "descending" : "ascending"}`}
                          className={`inline-flex items-center gap-2 rounded px-2 py-1 cursor-pointer hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-accent ${active ? "bg-accent/10 text-accent" : ""}`}
                        >
                          {head}
                          <span aria-hidden="true">
                            {active ? (sort.direction === "asc" ? "↑" : "↓") : "↕"}
                          </span>
                        </button>
                      ) : (
                        head
                      )}
                    </th>
                  );
                },
              )}
            </tr>
          </thead>
          <tbody>
            {filteredVocab.map((v) => {
              let statusColor = "bg-gray-400";
              if (v.worst_status.toLowerCase() === "perfect") statusColor = "bg-green-500";
              else if (v.worst_status.toLowerCase() === "good") statusColor = "bg-yellow-400";
              else if (v.worst_status.toLowerCase() === "weak") statusColor = "bg-red-500";

              return (
                <tr
                  key={v.id}
                  className="hover:bg-gray-100 cursor-pointer"
                  style={{ backgroundColor: "var(--color-card-bg)" }}
                  onClick={() => router.push(`/japanese/vocabulary/${v.id}`)}
                >
                  {/* Star column */}
                  <td
                    className="px-2 py-2"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleStar(v.id, v.starred);
                    }}
                  >
                    {v.starred ? (
                      <SolidStarIcon className="w-5 h-5 text-yellow-400 inline-block" />
                    ) : (
                      <OutlineStarIcon className="w-5 h-5 text-gray-400 inline-block" />
                    )}
                  </td>
                  <td className="px-4 py-2">{v.english}</td>
                  <td className="px-4 py-2">{v.japanese}</td>
                  <td className="px-4 py-2">{vocabularyReadings(v).join(" / ")}</td>
                  <td className="px-4 py-2">
                    <span
                      className={`inline-block w-3 h-3 rounded-full ${statusColor}`}
                      title={v.worst_status}
                    ></span>
                  </td>
                  <td className="px-4 py-2">{v.percentage}</td>
                  <td className="px-4 py-2">{v.category_name}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

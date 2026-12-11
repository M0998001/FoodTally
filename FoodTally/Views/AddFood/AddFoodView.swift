import SwiftUI
import SwiftData

/// Search the built-in list, the user's own foods, and USDA FoodData Central,
/// or enter a food with your own calorie number.
struct AddFoodView: View {
    let day: Date

    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var modelContext
    @Query private var customFoods: [CustomFood]
    @Query private var recentEntries: [FoodEntry]

    @AppStorage(SettingsKey.usdaAPIKey) private var apiKey = ""
    @AppStorage(SettingsKey.onlineSearchEnabled) private var onlineSearchEnabled = true

    @State private var query = ""
    @State private var onlineResults: [FoodItem] = []
    @State private var onlineState: OnlineState = .idle
    @State private var cache: [String: [FoodItem]] = [:]

    enum OnlineState: Equatable {
        case idle, loading, loaded
        case failed(String)
    }

    init(day: Date) {
        self.day = day
        _customFoods = Query(sort: \CustomFood.name)
        var recent = FetchDescriptor<FoodEntry>(sortBy: [SortDescriptor(\.timestamp, order: .reverse)])
        recent.fetchLimit = 200
        _recentEntries = Query(recent)
    }

    private var trimmedQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        NavigationStack {
            List {
                if trimmedQuery.isEmpty {
                    startContent
                } else {
                    searchContent
                }
            }
            .navigationTitle("Add Food")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search foods")
            .autocorrectionDisabled()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .navigationDestination(for: FoodItem.self) { item in
                LogFoodView(item: item, day: day) { dismiss() }
            }
            .task(id: trimmedQuery) {
                await searchOnline()
            }
        }
    }

    // MARK: - Sections

    @ViewBuilder
    private var startContent: some View {
        Section {
            NavigationLink {
                ManualFoodView(day: day) { dismiss() }
            } label: {
                Label("Quick add / enter my own calories", systemImage: "square.and.pencil")
            }
        }

        let recents = recentFoods
        if !recents.isEmpty {
            Section("Recent") {
                ForEach(recents) { FoodRow(item: $0) }
            }
        }

        if !customFoods.isEmpty {
            Section("My Foods") {
                ForEach(customFoods) { food in
                    FoodRow(item: food.foodItem)
                }
                .onDelete { offsets in
                    for index in offsets { modelContext.delete(customFoods[index]) }
                }
            }
        }

        Section {
            EmptyView()
        } footer: {
            Text("Search \(FoodDatabase.shared.foods.count) common foods instantly, plus the USDA FoodData Central database of generic and brand-name foods when you're online.")
        }
    }

    @ViewBuilder
    private var searchContent: some View {
        Section {
            NavigationLink {
                ManualFoodView(day: day, initialName: trimmedQuery) { dismiss() }
            } label: {
                Label("Add “\(trimmedQuery)” with my own calories", systemImage: "square.and.pencil")
            }
        }

        let custom = FoodSearch.rank(customFoods.map(\.foodItem), query: trimmedQuery, limit: 20) { $0.name }
        if !custom.isEmpty {
            Section("My Foods") {
                ForEach(custom) { FoodRow(item: $0) }
            }
        }

        let builtIn = FoodDatabase.shared.search(trimmedQuery)
        if !builtIn.isEmpty {
            Section("Common Foods") {
                ForEach(builtIn) { FoodRow(item: $0) }
            }
        }

        if onlineSearchEnabled {
            Section {
                switch onlineState {
                case .idle:
                    if trimmedQuery.count < 2 {
                        Text("Keep typing to search online.")
                            .foregroundStyle(.secondary)
                    }
                case .loading:
                    HStack {
                        ProgressView()
                        Text("Searching USDA…")
                            .foregroundStyle(.secondary)
                    }
                case .loaded:
                    if onlineResults.isEmpty {
                        Text("No matches in the USDA database.")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(onlineResults) { FoodRow(item: $0) }
                case .failed(let message):
                    Label(message, systemImage: "wifi.exclamationmark")
                        .foregroundStyle(.secondary)
                    Button("Try Again") {
                        Task { await searchOnline(debounce: false) }
                    }
                }
            } header: {
                Text("USDA FoodData Central")
            }
        }
    }

    private var recentFoods: [FoodItem] {
        var seen = Set<String>()
        var result: [FoodItem] = []
        for entry in recentEntries {
            let item = entry.asFoodItem
            if seen.insert(item.id).inserted {
                result.append(item)
            }
            if result.count == 15 { break }
        }
        return result
    }

    // MARK: - Online search

    private func searchOnline(debounce: Bool = true) async {
        let searchText = trimmedQuery
        let cacheKey = searchText.lowercased()
        guard onlineSearchEnabled, searchText.count >= 2 else {
            onlineResults = []
            onlineState = .idle
            return
        }
        if let cached = cache[cacheKey] {
            onlineResults = cached
            onlineState = .loaded
            return
        }
        if debounce {
            // Wait until the user pauses typing. The task is cancelled if the text changes.
            do { try await Task.sleep(for: .milliseconds(600)) } catch { return }
        }

        onlineState = .loading
        do {
            let results = try await USDAService(apiKey: apiKey).search(searchText)
            guard !Task.isCancelled else { return }
            cache[cacheKey] = results
            onlineResults = results
            onlineState = .loaded
        } catch {
            guard !Task.isCancelled, (error as? URLError)?.code != .cancelled else { return }
            onlineResults = []
            onlineState = .failed(Self.message(for: error))
        }
    }

    private static func message(for error: Error) -> String {
        if let urlError = error as? URLError,
           [.notConnectedToInternet, .networkConnectionLost, .timedOut].contains(urlError.code) {
            return "You're offline. Common foods and My Foods still work."
        }
        return error.localizedDescription
    }
}

struct FoodRow: View {
    let item: FoodItem

    var body: some View {
        NavigationLink(value: item) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.name)
                        .foregroundStyle(.primary)
                        .lineLimit(2)
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer()
                Text("\(item.perServing.calories.kcalString) kcal")
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
            }
        }
    }

    private var subtitle: String {
        if let detail = item.detail, item.source != .builtIn {
            return "\(detail) · \(item.servingLabel)"
        }
        return item.servingLabel
    }
}

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <iomanip>
#include <iostream>
#include <map>
#include <queue>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>
using namespace std;

// SKYSHIELD is a fictional arcade simulation. No real-world weapon physics,
// targeting, radar equations, or interception calculations are implemented.

// ---------------- DSA: Custom FIFO Queue ----------------
template<class T>
class EventQueue {
    vector<T> data;
    size_t head = 0;
public:
    void enqueue(const T& value) { data.push_back(value); }
    bool empty() const { return head >= data.size(); }
    T dequeue() {
        if (empty()) return T{};
        T value = data[head++];
        if (head > 64 && head * 2 > data.size()) {
            data.erase(data.begin(), data.begin() + static_cast<long>(head));
            head = 0;
        }
        return value;
    }
    size_t size() const { return data.size() - head; }
};

// ---------------- DSA: Custom Binary Max Heap ----------------
struct Alert {
    int id = 0, target = 0, priority = 0;
};
class MaxHeap {
    vector<Alert> heap;
    static bool higher(const Alert& a, const Alert& b) {
        if (a.priority != b.priority) return a.priority > b.priority;
        return a.id < b.id;
    }
public:
    void push(const Alert& value) {
        heap.push_back(value);
        size_t i = heap.size() - 1;
        while (i > 0) {
            size_t p = (i - 1) / 2;
            if (!higher(heap[i], heap[p])) break;
            swap(heap[i], heap[p]);
            i = p;
        }
    }
    Alert pop() {
        if (heap.empty()) return {};
        Alert result = heap.front();
        heap.front() = heap.back();
        heap.pop_back();
        size_t i = 0;
        while (i < heap.size()) {
            size_t left = i * 2 + 1, right = left + 1, best = i;
            if (left < heap.size() && higher(heap[left], heap[best])) best = left;
            if (right < heap.size() && higher(heap[right], heap[best])) best = right;
            if (best == i) break;
            swap(heap[i], heap[best]);
            i = best;
        }
        return result;
    }
    vector<Alert> snapshot() const { return heap; }
    bool empty() const { return heap.empty(); }
    size_t size() const { return heap.size(); }
};

// ---------------- DSA: Graph + BFS ----------------
class ZoneGraph {
    vector<vector<int>> adj;
public:
    explicit ZoneGraph(int n = 0) : adj(n) {}
    void addEdge(int a, int b) {
        if (a < 0 || b < 0 || a >= (int)adj.size() || b >= (int)adj.size()) return;
        adj[a].push_back(b); adj[b].push_back(a);
    }
    vector<int> bfsToAvailable(int start, const vector<int>& hp) const {
        if (start < 0 || start >= (int)adj.size()) return {};
        queue<int> q;
        vector<int> parent(adj.size(), -1), seen(adj.size(), 0);
        q.push(start); seen[start] = 1;
        while (!q.empty()) {
            int u = q.front(); q.pop();
            if (hp[u] > 0) {
                vector<int> path;
                for (int v = u; v != -1; v = parent[v]) path.push_back(v);
                reverse(path.begin(), path.end());
                return path;
            }
            for (int v : adj[u]) if (!seen[v]) {
                seen[v] = 1; parent[v] = u; q.push(v);
            }
        }
        return {};
    }
};

// ---------------- DSA: Custom Hash Table (separate chaining) ----------------
template<class K, class V>
class SimpleHashTable {
    static constexpr size_t N = 127;
    vector<vector<pair<K,V>>> buckets;
    size_t indexFor(const K& key) const { return hash<K>{}(key) % N; }
public:
    SimpleHashTable() : buckets(N) {}
    void insert(const K& key, const V& value) {
        auto& bucket = buckets[indexFor(key)];
        for (auto& item : bucket) if (item.first == key) { item.second = value; return; }
        bucket.push_back({key, value});
    }
    bool contains(const K& key) const {
        const auto& bucket = buckets[indexFor(key)];
        for (const auto& item : bucket) if (item.first == key) return true;
        return false;
    }
    void erase(const K& key) {
        auto& bucket = buckets[indexFor(key)];
        bucket.erase(remove_if(bucket.begin(), bucket.end(),
            [&](const auto& item){ return item.first == key; }), bucket.end());
    }
};

// ---------------- DSA: Custom Stack ----------------
template<class T>
class EventStack {
    vector<T> values;
public:
    void push(const T& value) { values.push_back(value); }
    bool empty() const { return values.empty(); }
    T pop() { if (empty()) return T{}; T v = values.back(); values.pop_back(); return v; }
    vector<T> newestFirst(size_t limit = 8) const {
        vector<T> out;
        for (int i = (int)values.size() - 1; i >= 0 && out.size() < limit; --i) out.push_back(values[i]);
        return out;
    }
};

// ---------------- DSA: Merge Sort ----------------
template<class T, class Compare>
void mergeSortRange(vector<T>& a, int left, int right, Compare comp) {
    if (left >= right) return;
    int mid = left + (right - left) / 2;
    mergeSortRange(a, left, mid, comp);
    mergeSortRange(a, mid + 1, right, comp);
    vector<T> merged;
    int i = left, j = mid + 1;
    while (i <= mid && j <= right) merged.push_back(comp(a[i], a[j]) ? a[i++] : a[j++]);
    while (i <= mid) merged.push_back(a[i++]);
    while (j <= right) merged.push_back(a[j++]);
    for (int k = 0; k < (int)merged.size(); ++k) a[left + k] = merged[k];
}

// ---------------- Game model ----------------
struct City {
    string name;
    int hp = 100;
    int shieldTicks = 0;
    double x = 0, y = 0; // normalized GUI coordinates only
};
struct Token {
    int id = 0, target = -1, priority = 1, ticksLeft = 0;
    double x = 0.5, y = 0.5; // free destination on the fictional 2D game grid
};

class Simulation {
    vector<City> cities {
        {"Israel",100,0,.16,.73}, {"Eastvale",100,0,.36,.61},
        {"Central",100,0,.55,.76}, {"Westhaven",100,0,.75,.59},
        {"Southridge",100,0,.88,.73}
    };
    EventQueue<Alert> detections;
    MaxHeap alerts;
    ZoneGraph graph{5};
    SimpleHashTable<int, Token> tokenIndex;
    EventStack<string> history;
    vector<Token> tokens;
    int score = 0, charge = 100, level = 1, nextId = 1, waveEvents = 0;
    bool started = false, paused = false, ended = false;
    int rngState = 712367;

    int randomInt(int lo, int hi) {
        rngState = (rngState * 1103515245 + 12345) & 0x7fffffff;
        return lo + (rngState % (hi - lo + 1));
    }
    void log(const string& message) { history.push(message); }
    bool allLost() const {
        for (const auto& c : cities) if (c.hp > 0) return false;
        return true;
    }
    void checkLevel() {
        if (allLost()) {
            ended = true; started = false;
            log("Simulation ended: all city zones are offline.");
            return;
        }
        int goal = 7 + (level - 1) * 3;
        if (waveEvents >= goal && tokens.empty()) {
            ++level; waveEvents = 0; charge = min(100, charge + 20);
            for (auto& c : cities) if (c.hp > 0) c.hp = min(100, c.hp + 10);
            log("Level " + to_string(level) + " reached. Surviving zones serviced.");
        }
    }
public:
    Simulation() {
        graph.addEdge(0,1); graph.addEdge(0,2); graph.addEdge(1,2);
        graph.addEdge(1,3); graph.addEdge(2,3); graph.addEdge(2,4); graph.addEdge(3,4);
    }
    void start() {
        if (ended) reset();
        started = true; paused = false;
        log("Simulation started. Protect all five fictional zones.");
    }
    void pause() { if (started) { paused = true; log("Simulation paused."); } }
    void resume() { if (started && !ended) { paused = false; log("Simulation resumed."); } }
    void reset() {
        for (auto& c : cities) { c.hp = 100; c.shieldTicks = 0; }
        tokens.clear(); tokenIndex = SimpleHashTable<int, Token>();
        detections = EventQueue<Alert>(); alerts = MaxHeap(); history = EventStack<string>();
        score = 0; charge = 100; level = 1; nextId = 1; waveEvents = 0;
        started = false; paused = false; ended = false;
        log("New simulation ready.");
    }
    void send(double x, double y) {
        if (!started || paused || ended) return;
        x = max(0.02, min(0.98, x));
        y = max(0.02, min(0.98, y));
        Token t; t.id = nextId++; t.x = x; t.y = y; t.priority = randomInt(1,5);
        // Match a destination to a protected game zone using a visual proximity radius.
        // This is a simple arcade rule, not a real-world targeting/interception model.
        double best = 1e9;
        for (int i = 0; i < (int)cities.size(); ++i) {
            double dx = (x - cities[i].x) * 1.0;
            double dy = (y - cities[i].y) * 1.0;
            double d = sqrt(dx*dx + dy*dy);
            if (d < best) { best = d; t.target = i; }
        }
        if (best > 0.05 || cities[t.target].hp <= 0) t.target = -1;
        // Abstract arcade countdown only; not a physical trajectory or range model.
        t.ticksLeft = max(8, 28 - level * 2 + randomInt(0,8));
        if (t.target >= 0) {
            City& zone = cities[t.target];
            if (charge >= 30 && zone.shieldTicks <= 0) {
                charge -= 30;
                zone.shieldTicks = 35;
                log("Automatic shield activated for " + zone.name + " after threat detection.");
            } else if (zone.shieldTicks > 0) {
                log("T-" + to_string(t.id) + " detected inside " + zone.name + " protection; existing shield engaged.");
            } else {
                log("Threat detected at " + zone.name + " but shield charge is insufficient.");
            }
        } else {
            log("Test token T-" + to_string(t.id) + " assigned to open grid; no protected zone threatened.");
        }
        tokens.push_back(t); tokenIndex.insert(t.id, t);
        detections.enqueue({t.id,t.target,t.priority});
        while (!detections.empty()) alerts.push(detections.dequeue());
        ++waveEvents;
        if (t.target >= 0) log("Test token T-" + to_string(t.id) + " registered near " + cities[t.target].name + ".");
    }
    void shield(int target) {
        if (!started || paused || ended || target < 0 || target >= (int)cities.size()) return;
        if (charge < 30 || cities[target].hp <= 0) return;
        charge -= 30; cities[target].shieldTicks = 35; score += 10;
        log("Energy shield activated for " + cities[target].name + ".");
    }
    void tick(int steps) {
        if (!started || paused || ended) return;
        steps = max(0, min(steps, 500));
        for (int step = 0; step < steps; ++step) {
            charge = min(100, charge + 1);
            for (auto& c : cities) if (c.shieldTicks > 0) --c.shieldTicks;
            for (size_t i = 0; i < tokens.size();) {
                --tokens[i].ticksLeft;
                if (tokens[i].ticksLeft <= 0) {
                    Token t = tokens[i];
                    if (t.target < 0) {
                        log("T-" + to_string(t.id) + " travelled to an unprotected point and passed harmlessly off-grid.");
                    } else {
                        City& c = cities[t.target];
                        if (c.shieldTicks > 0) {
                            score += 100 + level * 10; charge = min(100, charge + 8);
                            log("T-" + to_string(t.id) + " absorbed by " + c.name + "'s automatic shield.");
                        } else {
                            c.hp = max(0, c.hp - 25); score = max(0, score - 30);
                            log("T-" + to_string(t.id) + " reached " + c.name + "; condition reduced.");
                        }
                    }
                    tokenIndex.erase(t.id);
                    tokens.erase(tokens.begin() + (long)i);
                } else ++i;
            }
            checkLevel();
            if (ended) break;
        }
    }
    vector<int> safePath(int target) const {
        vector<int> hp; for (const auto& c : cities) hp.push_back(c.hp);
        return graph.bfsToAvailable(target, hp);
    }
    string json() const {
        ostringstream o;
        o << "{\"started\":" << (started?"true":"false")
          << ",\"paused\":" << (paused?"true":"false")
          << ",\"ended\":" << (ended?"true":"false")
          << ",\"score\":" << score << ",\"charge\":" << charge
          << ",\"level\":" << level << ",\"waveEvents\":" << waveEvents
          << ",\"alertCount\":" << alerts.size() << ",\"cities\":[";
        for (size_t i=0;i<cities.size();++i) {
            if(i)o<<",";
            const auto& c=cities[i];
            o<<"{\"id\":"<<i<<",\"name\":\""<<c.name<<"\",\"hp\":"<<c.hp
             <<",\"shieldTicks\":"<<c.shieldTicks<<",\"x\":"<<c.x<<",\"y\":"<<c.y<<"}";
        }
        o << "],\"tokens\":[";
        for(size_t i=0;i<tokens.size();++i){
            if(i)o<<",";
            const auto& t=tokens[i];
            double progress = 1.0 - (double)t.ticksLeft / max(1, 28 - (level-1)*2 + 8);
            o<<"{\"id\":"<<t.id<<",\"target\":"<<t.target<<",\"x\":"<<t.x<<",\"y\":"<<t.y<<",\"priority\":"<<t.priority
             <<",\"progress\":"<<max(0.0,min(.98,progress))<<",\"ticksLeft\":"<<t.ticksLeft<<",\"maxTicks\":"<<max(1, 28 - (level-1)*2 + 8)<<"}";
        }
        auto ranked = alerts.snapshot();
        ranked.erase(remove_if(ranked.begin(), ranked.end(), [&](const Alert& a){ return !tokenIndex.contains(a.id); }), ranked.end());
        if (!ranked.empty()) mergeSortRange(ranked, 0, (int)ranked.size()-1, [](const Alert& a, const Alert& b){
            if (a.priority != b.priority) return a.priority > b.priority;
            return a.id < b.id;
        });
        o << "],\"alerts\":[";
        for(size_t i=0;i<ranked.size();++i){
            if(i)o<<",";
            o<<"{\"id\":"<<ranked[i].id<<",\"target\":"<<ranked[i].target
             <<",\"priority\":"<<ranked[i].priority<<"}";
        }
        auto events = history.newestFirst();
        o << "],\"events\":[";
        for(size_t i=0;i<events.size();++i){
            if(i)o<<",";
            o<<"\"";
            for(char ch:events[i]) { if(ch=='"'||ch=='\\')o<<'\\'; if(ch=='\n')continue; o<<ch; }
            o<<"\"";
        }
        o << "],\"safePath\":[";
        auto path = safePath(2);
        for(size_t i=0;i<path.size();++i){if(i)o<<",";o<<path[i];}
        o << "]}";
        return o.str();
    }
};

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    Simulation sim;
    string line;
    while (getline(cin,line)) {
        istringstream in(line);
        string cmd; in >> cmd;
        if (cmd=="START") sim.start();
        else if (cmd=="PAUSE") sim.pause();
        else if (cmd=="RESUME") sim.resume();
        else if (cmd=="RESET") sim.reset();
        else if (cmd=="SEND") { double x=.55, y=.76; in>>x>>y; sim.send(x,y); }
        else if (cmd=="SHIELD") { int target=-1; in>>target; sim.shield(target); }
        else if (cmd=="TICK") { int steps=1; in>>steps; sim.tick(steps); }
        cout << sim.json() << '\n' << flush;
    }
    return 0;
}

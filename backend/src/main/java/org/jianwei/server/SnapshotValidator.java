package org.jianwei.server;

import java.util.Set;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/** 仅检查结构、取值范围及字段一致性；快照来自浏览器，校验通过不等于后端独立验证了计算结果。 */
@Component
final class SnapshotValidator {
    static final String ENGINE_VERSION = "0.2.0";
    private static final Set<String> DATASETS = Set.of("circle", "xor", "spiral", "regression", "outliers", "cfd");
    private static final Set<String> ACTIVATIONS = Set.of("tanh", "relu", "sigmoid");

    void validate(String kind, JsonNode snapshot) {
        require(snapshot != null && snapshot.isObject(), "实验快照必须是 JSON 对象。");
        validateTree(snapshot, 0, new int[]{0});
        text(snapshot, "engineVersion", Set.of(ENGINE_VERSION));
        if ("workbench".equals(kind)) workbench(snapshot);
        else if ("comparison".equals(kind)) comparison(snapshot);
        else throw ApiException.badRequest("实验类型须为 workbench 或 comparison。");
    }

    private void workbench(JsonNode root) {
        text(root, "format", Set.of("jianwei-experiment"));
        integer(root.path("formatVersion"), 2, 2);
        JsonNode config = root.path("config");
        config(config, true);
        JsonNode state = root.path("state");
        state(state);
        require(config.equals(state.path("config")), "快照配置与训练状态不一致。");
        JsonNode history = root.path("history");
        require(history.isArray() && history.size() >= 1 && history.size() <= 2000, "工作台训练历史须为 1–2000 条。");
        int previous = -1, steps = state.path("stepCount").asInt();
        boolean classification = classification(config);
        for (int i = 0; i < history.size(); i++) {
            JsonNode point = history.get(i);
            int step = integer(point.path("step"), previous + 1, steps);
            metric(point, classification, step);
            metric(point.path("validation"), classification, step);
            previous = step;
        }
        integer(root.path("sampleIndex"), 0, 100000);
        if (root.has("testExposureCount")) integer(root.path("testExposureCount"), 0, Integer.MAX_VALUE);
    }

    private void comparison(JsonNode root) {
        text(root, "format", Set.of("jianwei-comparison"));
        integer(root.path("formatVersion"), 1, 1);
        JsonNode controller = root.path("controller");
        text(controller, "format", Set.of("jianwei-comparison"));
        integer(controller.path("formatVersion"), 1, 1);
        text(controller, "engineVersion", Set.of(ENGINE_VERSION));
        JsonNode options = controller.path("options"), base = options.path("baseConfig");
        config(base, false);
        text(options, "factor", Set.of("activation", "learningRate", "loss"));
        String factor = options.path("factor").asString();
        require(!options.path("leftValue").equals(options.path("rightValue")), "左右对照条件不能相同。");
        JsonNode left = controller.path("left"), right = controller.path("right");
        state(left); state(right);
        int steps = left.path("stepCount").asInt();
        require(steps == right.path("stepCount").asInt(), "左右对照步数不一致。");
        // 只允许选定的对照因素在两侧不同，其余配置必须与基础配置一致。
        for (String key : Set.of("hidden", "activation", "learningRate", "dataset", "seed", "loss")) {
            if (key.equals(factor)) {
                require(left.path("config").path(key).equals(options.path("leftValue"))
                        && right.path("config").path(key).equals(options.path("rightValue")), "对照因素与状态不一致。");
            } else {
                require(left.path("config").path(key).equals(base.path(key))
                        && right.path("config").path(key).equals(base.path(key)), "对照固定条件不一致。");
            }
        }
        text(controller, "status", Set.of("exploring", "finalized"));
        boolean finalized = "finalized".equals(controller.path("status").asString());
        boolean classification = classification(base);
        // 已终评的快照必须携带一致的选择记录与测试缓存；这里核对字段关系，不重新计算测试指标。
        if (finalized) {
            JsonNode selection = controller.path("selection"), evaluation = controller.path("finalEvaluation");
            text(selection, "side", Set.of("left", "right"));
            String side = selection.path("side").asString();
            require(side.equals(evaluation.path("side").asString()), "选择与最终评价不一致。");
            integer(selection.path("step"), steps, steps);
            integer(evaluation.path("step"), steps, steps);
            metric(selection.path("validation"), classification, steps);
            scores(selection.path("scores"), classification);
            JsonNode selected = side.equals("left") ? left : right;
            JsonNode other = side.equals("left") ? right : left;
            require(selected.path("finalized").asBoolean() && !other.path("finalized").asBoolean(), "最终评价冻结状态不一致。");
            require(evaluation.path("test").equals(selected.path("testMetrics")), "最终评价缓存不一致。");
            require(side.equals(root.path("selectedSide").asString("")), "界面选择与终评记录不一致。");
            integer(root.path("testExposureCount"), 1, Integer.MAX_VALUE);
        } else {
            require(controller.path("selection").isNull() && controller.path("finalEvaluation").isNull()
                    && !left.path("finalized").asBoolean() && !right.path("finalized").asBoolean(), "未终评实验不能包含测试缓存。");
        }
        JsonNode history = root.path("history");
        require(history.isArray() && history.size() >= 1 && history.size() <= 500, "对照历史须为 1–500 条。");
        int previous = -1;
        for (int i = 0; i < history.size(); i++) {
            JsonNode point = history.get(i);
            previous = integer(point.path("step"), previous + 1, steps);
            if (i == 0) require(previous == 0, "对照历史须保留初始状态。");
            scores(point.path("left"), classification); scores(point.path("right"), classification);
        }
        require(previous == steps, "对照历史末步与训练状态不一致。");
        text(root, "selectedSide", Set.of("", "left", "right"));
        text(root, "metric", classification ? Set.of("valAccuracy", "valBCE") : Set.of("valMAE", "valRMSE"));
        integer(root.path("testExposureCount"), 0, Integer.MAX_VALUE);
    }

    private void config(JsonNode config, boolean workbench) {
        require(config.isObject(), "缺少实验配置。");
        JsonNode hidden = config.path("hidden");
        // 工作台遵守界面配置范围；对照案例额外允许无隐藏层的线性基线和单神经元网络。
        require(hidden.isArray() && hidden.size() >= (workbench ? 1 : 0) && hidden.size() <= 3, "隐藏层数量无效。");
        for (int i = 0; i < hidden.size(); i++) integer(hidden.get(i), workbench ? 2 : 1, 8);
        text(config, "dataset", DATASETS); text(config, "activation", ACTIVATIONS);
        text(config, "loss", classification(config) ? Set.of("bce") : Set.of("mse", "mae"));
        double learningRate = finite(config.path("learningRate"), 0);
        require(learningRate > 0 && (!workbench || learningRate >= .01 && learningRate <= .3), "学习率超出支持范围。");
        long seed = longInteger(config.path("seed"), workbench ? 1 : 0, workbench ? 999999 : 4294967295L);
    }

    private void state(JsonNode state) {
        require(state.isObject(), "缺少训练状态。");
        text(state, "engineVersion", Set.of(ENGINE_VERSION));
        JsonNode config = state.path("config");
        config(config, false);
        boolean cfd = "cfd".equals(config.path("dataset").asString());
        // CFD 按完整工况分组划分，其余合成数据使用固定比例划分；版本必须与计算引擎匹配。
        text(state, "dataVersion", Set.of(cfd ? "parallel-plate-fdm-v1" : "synthetic-v2"));
        text(state, "splitVersion", Set.of(cfd ? "group-8-2-2-v1" : "fixed-60-20-20-v1"));
        int steps = integer(state.path("stepCount"), 0, 10000);
        JsonNode hidden = config.path("hidden"), weights = state.path("weights"), biases = state.path("biases");
        require(weights.isArray() && biases.isArray() && weights.size() == hidden.size() + 1 && biases.size() == weights.size(), "权重层数无效。");
        int inputs = 2;
        for (int layer = 0; layer < weights.size(); layer++) {
            int outputs = layer < hidden.size() ? hidden.get(layer).asInt() : 1;
            JsonNode matrix = weights.get(layer), vector = biases.get(layer);
            require(matrix.isArray() && matrix.size() == outputs && vector.isArray() && vector.size() == outputs, "权重或偏置维度无效。");
            for (int neuron = 0; neuron < outputs; neuron++) {
                JsonNode row = matrix.get(neuron);
                require(row.isArray() && row.size() == inputs, "权重矩阵维度无效。");
                for (int input = 0; input < inputs; input++) finite(row.get(input), -Double.MAX_VALUE);
                finite(vector.get(neuron), -Double.MAX_VALUE);
            }
            inputs = outputs;
        }
        require(state.path("finalized").isBoolean(), "缺少终评冻结状态。");
        if (state.path("finalized").asBoolean()) metric(state.path("testMetrics"), classification(config), steps);
        else require(state.path("testMetrics").isNull(), "未终评实验不能包含测试缓存。");
    }

    private void metric(JsonNode metric, boolean classification, int step) {
        require(metric.isObject(), "指标格式无效。");
        integer(metric.path("step"), step, step);
        finite(metric.path("loss"), 0); finite(metric.path("mae"), 0); finite(metric.path("rmse"), 0);
        if (classification) require(finite(metric.path("accuracy"), 0) <= 1, "准确率须在 0–1 之间。");
        else require(metric.path("accuracy").isNull(), "回归实验的准确率应为 null。");
    }

    private void scores(JsonNode scores, boolean classification) {
        require(scores.isObject(), "共同指标格式无效。");
        if (classification) {
            require(finite(scores.path("valAccuracy"), 0) <= 1, "验证准确率须在 0–1 之间。");
            finite(scores.path("valBCE"), 0);
        } else {
            finite(scores.path("valMAE"), 0); finite(scores.path("valRMSE"), 0);
        }
    }

    private boolean classification(JsonNode config) { return Set.of("circle", "xor", "spiral").contains(config.path("dataset").asString("")); }
    private void validateTree(JsonNode node, int depth, int[] count) {
        // 未知扩展字段也参与遍历，限制整体复杂度并阻止非有限数值进入实验 JSON 快照。
        require(depth <= 48 && ++count[0] <= 200000, "实验快照的嵌套或节点数量超出支持范围。");
        if (node.isNumber()) require(Double.isFinite(node.asDouble(Double.NaN)), "快照不能包含非有限数值。");
        if (node.isContainer()) {
            for (JsonNode child : node.values()) validateTree(child, depth + 1, count);
        }
    }
    private void text(JsonNode node, String key, Set<String> allowed) {
        require(node.path(key).isString() && allowed.contains(node.path(key).asString()), "不支持的版本或字段：" + key + "。");
    }
    private int integer(JsonNode node, int min, int max) { return (int) longInteger(node, min, max); }
    private long longInteger(JsonNode node, long min, long max) {
        require(node.isIntegralNumber() && node.canConvertToLong() && node.asLong() >= min && node.asLong() <= max, "整数参数超出支持范围。");
        return node.asLong();
    }
    private double finite(JsonNode node, double min) {
        double value = node.asDouble(Double.NaN);
        require(node.isNumber() && Double.isFinite(value) && value >= min, "数值须为支持范围内的有限数。");
        return value;
    }
    private void require(boolean condition, String message) { if (!condition) throw ApiException.badRequest(message); }
}

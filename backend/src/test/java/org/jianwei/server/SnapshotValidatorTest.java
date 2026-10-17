package org.jianwei.server;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

class SnapshotValidatorTest {
    private final JsonMapper mapper = JsonMapper.builder().build();
    private final SnapshotValidator validator = new SnapshotValidator();
    private static final String WORKBENCH = """
        {"format":"jianwei-experiment","formatVersion":2,"engineVersion":"0.2.0",
         "config":{"hidden":[2],"activation":"tanh","dataset":"xor","loss":"bce","learningRate":0.08,"seed":42},
         "state":{"engineVersion":"0.2.0","dataVersion":"synthetic-v2","splitVersion":"fixed-60-20-20-v1",
           "config":{"hidden":[2],"activation":"tanh","dataset":"xor","loss":"bce","learningRate":0.08,"seed":42},
           "weights":[[[0.1,0.2],[0.3,0.4]],[[0.5,0.6]]],"biases":[[0,0],[0]],"stepCount":0,"finalized":false,"testMetrics":null},
         "history":[{"step":0,"loss":0.7,"mae":0.5,"rmse":0.5,"accuracy":0.5,
           "validation":{"step":0,"loss":0.7,"mae":0.5,"rmse":0.5,"accuracy":0.5}}],"sampleIndex":0}
        """;

    @Test void acceptsVersionedStateWithoutClaimingToVerifyItsNumerics() {
        // 结构合法即可接收；本测试不把浏览器提供的指标当成后端复算的证据。
        assertDoesNotThrow(() -> validator.validate("workbench", fixture()));
    }

    @Test void rejectsUnsupportedVersionInsteadOfSilentlyMigrating() {
        ObjectNode snapshot = fixture();
        snapshot.put("formatVersion", 1);
        assertThrows(ApiException.class, () -> validator.validate("workbench", snapshot));
    }

    @Test void rejectsConfigStateMismatch() {
        ObjectNode snapshot = fixture();
        ((ObjectNode) snapshot.path("config")).put("activation", "relu");
        assertThrows(ApiException.class, () -> validator.validate("workbench", snapshot));
    }

    @Test void rejectsWrongMatrixShape() {
        ObjectNode snapshot = fixture();
        ((ObjectNode) snapshot.path("state")).set("weights", mapper.readTree("[[[0.1]],[[0.5,0.6]]]"));
        assertThrows(ApiException.class, () -> validator.validate("workbench", snapshot));
    }

    @Test void rejectsEarlyTestExposureAndMissingFrozenCache() {
        ObjectNode snapshot = fixture();
        ((ObjectNode) snapshot.path("state")).put("finalized", true);
        assertThrows(ApiException.class, () -> validator.validate("workbench", snapshot));
        ((ObjectNode) snapshot.path("state")).put("finalized", false);
        ((ObjectNode) snapshot.path("state")).set("testMetrics", snapshot.path("history").get(0).path("validation"));
        assertThrows(ApiException.class, () -> validator.validate("workbench", snapshot));
    }

    @Test void acceptsFrozenStateOnlyWithMatchingFinalStep() {
        ObjectNode snapshot = fixture();
        ObjectNode state = (ObjectNode) snapshot.path("state");
        state.put("finalized", true);
        state.set("testMetrics", snapshot.path("history").get(0).path("validation").deepCopy());
        assertDoesNotThrow(() -> validator.validate("workbench", snapshot));
        ((ObjectNode) state.path("testMetrics")).put("step", 1);
        assertThrows(ApiException.class, () -> validator.validate("workbench", snapshot));
    }

    @Test void rejectsWrongCfdDataVersion() {
        ObjectNode snapshot = fixture();
        for (JsonNode config : new JsonNode[]{snapshot.path("config"), snapshot.path("state").path("config")}) {
            ((ObjectNode) config).put("dataset", "cfd");
            ((ObjectNode) config).put("loss", "mse");
        }
        assertThrows(ApiException.class, () -> validator.validate("workbench", snapshot));
    }

    @Test void rejectsUnboundedHistoryAndInvalidMetric() {
        ObjectNode snapshot = fixture();
        ((ObjectNode) snapshot.path("history").get(0)).put("loss", -1);
        assertThrows(ApiException.class, () -> validator.validate("workbench", snapshot));
        assertThrows(ApiException.class, () -> validator.validate("other", fixture()));
    }

    @Test void acceptsExploringAndFinalizedComparisonsProducedByTheRealEngine() throws IOException {
        // 样例由实际 JavaScript 引擎生成，用于验证跨语言存档格式，避免只测试手写的理想输入。
        assertDoesNotThrow(() -> validator.validate("comparison", comparisonFixture("exploring")));
        assertDoesNotThrow(() -> validator.validate("comparison", comparisonFixture("finalized")));
    }

    @Test void rejectsComparisonThatChangesAnUncontrolledCondition() throws IOException {
        ObjectNode snapshot = comparisonFixture("exploring");
        ((ObjectNode) snapshot.path("controller").path("right").path("config")).put("learningRate", .2);
        assertThrows(ApiException.class, () -> validator.validate("comparison", snapshot));
    }

    @Test void rejectsComparisonHistoryThatDropsItsInitialOrFinalStep() throws IOException {
        ObjectNode initial = comparisonFixture("exploring");
        ((ObjectNode) initial.path("history").get(0)).put("step", 1);
        assertThrows(ApiException.class, () -> validator.validate("comparison", initial));
        ObjectNode changed = comparisonFixture("exploring");
        ((ObjectNode) changed.path("history").get(1)).put("step", 2);
        assertThrows(ApiException.class, () -> validator.validate("comparison", changed));
    }

    @Test void rejectsChangedFrozenSelectionAndTestCache() throws IOException {
        ObjectNode snapshot = comparisonFixture("finalized");
        snapshot.put("selectedSide", "right");
        assertThrows(ApiException.class, () -> validator.validate("comparison", snapshot));
        ObjectNode cache = comparisonFixture("finalized");
        ((ObjectNode) cache.path("controller").path("finalEvaluation").path("test")).put("loss", 123.0);
        assertThrows(ApiException.class, () -> validator.validate("comparison", cache));
    }

    @Test void rejectsOverdeepUnknownMetadataBeforePassingItToMysqlJson() {
        ObjectNode snapshot = fixture(), current = snapshot;
        for (int i = 0; i < 50; i++) current = current.putObject("nested");
        assertThrows(ApiException.class, () -> validator.validate("workbench", snapshot));
    }

    @Test void permitsOptionalWorkbenchExposureCountButRejectsNegativeOrNonintegerValues() {
        ObjectNode snapshot = fixture();
        snapshot.put("testExposureCount", 3);
        assertDoesNotThrow(() -> validator.validate("workbench", snapshot));
        snapshot.put("testExposureCount", -1);
        assertThrows(ApiException.class, () -> validator.validate("workbench", snapshot));
        snapshot.put("testExposureCount", 1.5);
        assertThrows(ApiException.class, () -> validator.validate("workbench", snapshot));
    }

    private ObjectNode comparisonFixture(String status) throws IOException {
        try (var resource = getClass().getResourceAsStream("/comparison-" + status + ".json")) {
            assertNotNull(resource);
            return (ObjectNode) mapper.readTree(new String(resource.readAllBytes(), StandardCharsets.UTF_8));
        }
    }

    private ObjectNode fixture() { return (ObjectNode) mapper.readTree(WORKBENCH); }
}

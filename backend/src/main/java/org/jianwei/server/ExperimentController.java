package org.jianwei.server;

import java.security.Principal;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@RestController
class ExperimentController {
    record CreateExperiment(String title, String kind, JsonNode snapshot) {}
    private final ExperimentService experiments;
    private final UserService users;

    ExperimentController(ExperimentService experiments, UserService users) {
        this.experiments = experiments;
        this.users = users;
    }

    @GetMapping("/api/experiments")
    Map<String, List<ExperimentService.Summary>> list(Principal principal) {
        return Map.of("items", experiments.list(owner(principal)));
    }

    @PostMapping("/api/experiments")
    @ResponseStatus(HttpStatus.CREATED)
    ExperimentService.Summary create(Principal principal, @RequestBody CreateExperiment request) {
        return experiments.create(owner(principal), request.title(), request.kind(), request.snapshot());
    }

    @GetMapping("/api/experiments/{id}")
    ExperimentService.Detail get(Principal principal, @PathVariable String id) { return experiments.get(owner(principal), id); }

    @DeleteMapping("/api/experiments/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(Principal principal, @PathVariable String id) { experiments.delete(owner(principal), id); }

    @PostMapping("/api/experiments/{id}/share")
    ExperimentService.ShareLink share(Principal principal, @PathVariable String id) { return experiments.share(owner(principal), id); }

    @DeleteMapping("/api/experiments/{id}/share")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void revokeShare(Principal principal, @PathVariable String id) { experiments.revokeShare(owner(principal), id); }

    @GetMapping("/api/shares/{token}")
    ExperimentService.PublicShare publicShare(@PathVariable String token) { return experiments.publicShare(token); }

    // 所有者只能从已认证会话推导，不能由请求体或路径参数指定。
    private long owner(Principal principal) { return users.account(principal.getName()).id(); }
}

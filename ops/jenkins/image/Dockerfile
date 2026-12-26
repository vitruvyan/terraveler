# Jenkins controller. It schedules builds and never runs one (numExecutors: 0).
FROM jenkins/jenkins:2.580.3-lts-jdk21@sha256:161ec15b027ea80911256552191034bf2aaede1aa39dd06ca1fef60d9b585be5
COPY plugins.txt /usr/share/jenkins/ref/plugins.txt
RUN jenkins-plugin-cli --plugin-file /usr/share/jenkins/ref/plugins.txt
COPY casc /usr/share/jenkins/casc
COPY init/github-app.groovy /usr/share/jenkins/ref/init.groovy.d/github-app.groovy.override
COPY init/mercator-token.groovy /usr/share/jenkins/ref/init.groovy.d/mercator-token.groovy.override
